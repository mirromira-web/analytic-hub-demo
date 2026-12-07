from __future__ import annotations

import json
import re
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..llm.client import llm_client
from ..models import ActionProposal, Document, GrillingSession, GrillingTurn, Project
from ..semantic import rag_service
from .doc_agent import create_doc_change_proposal
from .intake_agent import process_incoming_event

PERSONA_LABELS = {
    "tech_lead": "Техлид / Архитектор",
    "business_owner": "Бизнес-заказчик (PO)",
    "security_auditor": "ИБ-аудитор",
    "qa_edge_cases": "QA / Edge-cases",
}


async def start_grilling_session(
    db: Session,
    project_id: int,
    mode: str = "chat",
    persona: str = "tech_lead",
    document_id: Optional[int] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    om_client = om or openmetadata_connector
    proj = db.get(Project, project_id)
    try:
        gaps = await om_client.detect_gaps(proj.code) if proj else []
    except Exception:
        gaps = []

    session = GrillingSession(
        project_id=project_id,
        document_id=document_id,
        mode=mode,
        persona=persona,
        status="active",
        coverage_pct=15 if gaps else 80,
        gaps_json=json.dumps(gaps, ensure_ascii=False),
        cue_cards_json="[]",
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    if mode == "chat":
        first_gap = gaps[0] if gaps else None
        role_title = PERSONA_LABELS.get(persona, "Техлид")
        if first_gap:
            q = (
                f"[{role_title}] Начинаем разбор требований проекта (по онтологии OpenMetadata). Первый критичный пробел: "
                f"«{first_gap['title']}» ({first_gap['description']}). "
                "Как именно это должно работать в граничных случаях и какой критерий приёмки вы фиксируете?"
            )
        else:
            q = (
                f"[{role_title}] Я проверил каталог OpenMetadata. Какие параметры SLA, деградации при отказе "
                "внешнего провайдера и безопасности мы ещё не зафиксировали в Confluence?"
            )
        db.add(
            GrillingTurn(
                session_id=session.id,
                role="agent",
                speaker=role_title,
                content=q,
                metadata_json=json.dumps({"gap": first_gap}, ensure_ascii=False),
            )
        )
        db.commit()

    return serialize_session(db, session)


def serialize_session(db: Session, session: GrillingSession) -> dict[str, Any]:
    turns = db.scalars(
        select(GrillingTurn).where(GrillingTurn.session_id == session.id).order_by(GrillingTurn.id.asc())
    ).all()
    return {
        "id": session.id,
        "project_id": session.project_id,
        "document_id": session.document_id,
        "mode": session.mode,
        "persona": session.persona,
        "status": session.status,
        "coverage_pct": session.coverage_pct,
        "gaps": json.loads(session.gaps_json or "[]"),
        "cue_cards": json.loads(session.cue_cards_json or "[]"),
        "turns": [
            {
                "id": t.id,
                "role": t.role,
                "speaker": t.speaker,
                "content": t.content,
                "metadata": json.loads(t.metadata_json or "{}"),
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in turns
        ],
        "created_at": session.created_at.isoformat() if session.created_at else None,
    }


async def handle_chat_turn(
    db: Session,
    session_id: int,
    analyst_message: str,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    om_client = om or openmetadata_connector
    session = db.get(GrillingSession, session_id)
    if not session:
        raise ValueError("Grilling session not found")

    db.add(
        GrillingTurn(
            session_id=session.id,
            role="analyst",
            speaker="Аналитик",
            content=analyst_message,
        )
    )
    db.commit()

    gaps = json.loads(session.gaps_json or "[]")
    turns = db.scalars(
        select(GrillingTurn).where(GrillingTurn.session_id == session.id).order_by(GrillingTurn.id.asc())
    ).all()
    ctx = await rag_service.retrieve_context_async(
        db, query=analyst_message, project_id=session.project_id, top_k=5, om_client=om_client
    )
    role_title = PERSONA_LABELS.get(session.persona, "Техлид")

    def _fallback() -> dict[str, Any]:
        is_concrete = len(analyst_message.strip()) >= 25 or bool(
            re.search(r"\d+|sla|мс|ms|токен|ttl|3ds|критери", analyst_message.lower())
        )
        answered_count = len([t for t in turns if t.role == "analyst"])
        next_gap = gaps[answered_count % len(gaps)] if gaps else None

        patches: list[dict[str, Any]] = []
        if is_concrete:
            patches.append(
                {
                    "kind": "openmetadata_fact",
                    "title": f"Зафиксировано на гриллинге: {analyst_message[:65]}",
                    "summary": analyst_message,
                    "fact_kind": "Decision",
                    "canonical_key": f"grill_dec_{session.id}_{answered_count}",
                }
            )
            patches.append(
                {
                    "kind": "confluence_change",
                    "section_heading": "Уточнённые требования (по итогам гриллинга)",
                    "after_snippet": f"- **[Решение с гриллинга ({role_title})]:** {analyst_message}",
                    "reason": f"Фиксация договорённости из чат-гриллинга #{session.id}",
                }
            )
            reply = (
                "Принято, конкретики достаточно — сформировал предложение факта для OpenMetadata и правки страницы в Confluence.\n\n"
                + (
                    f"Следующий вопрос ({next_gap['title']}): {next_gap['description']} Какие таймауты, fallback-сценарий и владелец процесса?"
                    if next_gap
                    else "Хорошо! А как система поведёт себя при частичном отказе AUTH-CORE или повторной отправке вебхука (идемпотентность)?"
                )
            )
            new_cov = min(100, session.coverage_pct + 22)
        else:
            reply = (
                "Ответ слишком общий — не хватает измеримых параметров (цифры, таймауты, коды ошибок, владелец). "
                "Уточните критерии приёмки, чтобы я мог зафиксировать их в OpenMetadata и ТЗ."
            )
            new_cov = min(100, session.coverage_pct + 5)

        return {"reply": reply, "coverage_pct": new_cov, "patches": patches}

    res = await llm_client.complete_json(
        system_prompt=(
            f"Ты проводишь жёсткий онлайн-гриллинг аналитика в роли «{role_title}». "
            "Оцени ответ аналитика: если есть конкретика — предложи запись факта в OpenMetadata (openmetadata_fact) и правку в Confluence (confluence_change), "
            "и задай следующий вопрос. Верни JSON: "
            "{\"reply\": str, \"coverage_pct\": int 0..100, \"patches\": [{\"kind\": \"openmetadata_fact|confluence_change\", \"title\": str, \"summary\": str, \"fact_kind\": str, \"section_heading\": str, \"after_snippet\": str, \"reason\": str}]}"
        ),
        user_prompt=f"Ответ аналитика: {analyst_message}\nПробелы: {json.dumps(gaps, ensure_ascii=False)}\n{ctx['context_text']}",
        fallback_fn=_fallback,
    )

    session.coverage_pct = int(res.get("coverage_pct", session.coverage_pct))
    created_proposals: list[int] = []
    proj = db.get(Project, session.project_id)

    target_doc = (
        db.get(Document, session.document_id)
        if session.document_id
        else db.scalar(
            select(Document).where(Document.project_id == session.project_id).order_by(Document.id.asc())
        )
    )

    for idx, p in enumerate(res.get("patches") or []):
        if p.get("kind") in ("openmetadata_fact", "ontology_decision"):
            key = p.get("canonical_key", f"grill_dec_{session.id}_{idx}")
            domain = proj.code if proj else "PAY-2026"
            prop = ActionProposal(
                project_id=session.project_id,
                source_agent="grilling",
                proposal_type="openmetadata_patch",
                title=p.get("title", "Зафиксировать факт в OpenMetadata"),
                rationale=f"Получено в сессии гриллинга #{session.id}",
                payload_json=json.dumps(
                    {
                        "om_entity_type": "glossaryTerm",
                        "fact_kind": p.get("fact_kind", "Decision"),
                        "domain": domain,
                        "fqn": f"{domain}.glossary.{key}",
                        "canonical_key": key,
                        "title": p.get("title", "Решение"),
                        "summary": p.get("summary", analyst_message),
                        "status": "approved",
                        "tags": [f"FactKind.{p.get('fact_kind', 'Decision')}"],
                    },
                    ensure_ascii=False,
                ),
                citations_json=json.dumps([f"grill:{session.id}"], ensure_ascii=False),
                status="pending",
            )
            db.add(prop)
            db.commit()
            db.refresh(prop)
            created_proposals.append(prop.id)
        elif p.get("kind") == "confluence_change" and target_doc:
            prop = create_doc_change_proposal(
                db=db,
                doc=target_doc,
                source_agent="grilling",
                title=f"Дополнить Confluence ({target_doc.title}) по итогам гриллинга",
                section_heading=p.get("section_heading", "Уточнённые требования"),
                before_snippet="",
                after_snippet=p.get("after_snippet", analyst_message),
                reason=p.get("reason", "Уточнено на онлайн-гриллинге"),
                citations=[f"grill:{session.id}"],
            )
            created_proposals.append(prop.id)

    db.add(
        GrillingTurn(
            session_id=session.id,
            role="agent",
            speaker=role_title,
            content=res.get("reply", ""),
            metadata_json=json.dumps({"proposals_created": created_proposals}, ensure_ascii=False),
        )
    )
    db.commit()
    db.refresh(session)
    return serialize_session(db, session)


async def handle_live_utterance(
    db: Session,
    session_id: int,
    speaker: str,
    text: str,
    timestamp: str = "",
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    om_client = om or openmetadata_connector
    session = db.get(GrillingSession, session_id)
    if not session:
        raise ValueError("Grilling session not found")

    db.add(
        GrillingTurn(
            session_id=session.id,
            role="stakeholder",
            speaker=speaker,
            content=text,
            metadata_json=json.dumps({"timestamp": timestamp}, ensure_ascii=False),
        )
    )
    db.commit()

    ctx = await rag_service.retrieve_context_async(
        db, query=text, project_id=session.project_id, top_k=5, om_client=om_client
    )

    def _fallback() -> dict[str, Any]:
        low = text.lower()
        cards: list[dict[str, Any]] = []

        if ("99.0%" in low or "99%" in low or "снизить sla" in low) and "99.5%" in ctx["context_text"]:
            cards.append(
                {
                    "type": "contradiction",
                    "severity": "critical",
                    "title": "Противоречие с утверждённым SLA!",
                    "message": f"{speaker} упоминает снижение SLA, но в OpenMetadata и Confluence зафиксирован минимальный SLA 99.5%.",
                    "citation": "[om:PAY-2026.glossary.sla_availability]",
                }
            )
            cards.append(
                {
                    "type": "ask_now",
                    "severity": "high",
                    "title": "Спросить прямо сейчас",
                    "message": "Уточните: кто подписывает исключение по SLA и как это влияет на договорные штрафы с эквайером?",
                    "citation": "",
                }
            )
        elif "card_token_v1" in low or ("токен" in low and ("30 минут" in low or "час" in low)):
            cards.append(
                {
                    "type": "contradiction",
                    "severity": "high",
                    "title": "Конфликт с политикой безопасности и SSO",
                    "message": "Политика AUTH ограничивает TTL платёжного токена <= 180–300 сек, а скоуп card_token_v1 заменяется на token_v2.",
                    "citation": "[om:AUTH-CORE.sso.oauth_token_v1]",
                }
            )
            cards.append(
                {
                    "type": "ask_now",
                    "severity": "high",
                    "title": "Спросить прямо сейчас",
                    "message": "Готова ли команда заказчика переключить интеграцию на короткоживущие токены v2 до релиза?",
                    "citation": "",
                }
            )
        elif any(k in low for k in ("решили", "фиксируем", "срок", "до пятницы", "нужно", "обязательно", "99.9%")):
            cards.append(
                {
                    "type": "captured_fact",
                    "severity": "medium",
                    "title": "Зафиксировано требование / договорённость",
                    "message": f"{speaker}: {text}",
                    "citation": "live-stream",
                }
            )
            cards.append(
                {
                    "type": "ask_now",
                    "severity": "medium",
                    "title": "Уточнить критерий приёмки",
                    "message": "Кто назначается владельцем этого пункта и к какому числу нужно обновить страницу в Confluence?",
                    "citation": "",
                }
            )
        else:
            cards.append(
                {
                    "type": "ask_now",
                    "severity": "low",
                    "title": "Контрольный вопрос суфлёра",
                    "message": "Попросите назвать конкретный сценарий отказа или измеримую метрику для этого тезиса.",
                    "citation": "",
                }
            )

        return {"cue_cards": cards}

    res = await llm_client.complete_json(
        system_prompt=(
            "Ты Live-суфлёр аналитика на онлайн-созвоне с заказчиком. Сверь реплику с онтологией OpenMetadata и Confluence (RAG). "
            "Верни JSON {\"cue_cards\": [{\"type\": \"contradiction|ask_now|captured_fact\", \"severity\": \"critical|high|medium|low\", \"title\": str, \"message\": str, \"citation\": str}]}"
        ),
        user_prompt=f"Реплика ({speaker}): {text}\n\n{ctx['context_text']}",
        fallback_fn=_fallback,
    )

    new_cards = res.get("cue_cards") or []
    existing_cards = json.loads(session.cue_cards_json or "[]")
    for c in new_cards:
        c["speaker"] = speaker
        c["trigger_text"] = text
    updated_cards = (existing_cards + new_cards)[-20:]
    session.cue_cards_json = json.dumps(updated_cards, ensure_ascii=False)
    session.coverage_pct = min(100, session.coverage_pct + 10)
    db.commit()
    db.refresh(session)

    return {
        "session_id": session.id,
        "new_cards": new_cards,
        "all_cards": updated_cards,
        "coverage_pct": session.coverage_pct,
    }


async def finalize_live_session(
    db: Session,
    session_id: int,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    session = db.get(GrillingSession, session_id)
    if not session:
        raise ValueError("Grilling session not found")

    turns = db.scalars(
        select(GrillingTurn).where(GrillingTurn.session_id == session.id).order_by(GrillingTurn.id.asc())
    ).all()
    transcript = "\n".join(f"[{t.speaker or t.role}]: {t.content}" for t in turns)
    speakers = list(dict.fromkeys([t.speaker for t in turns if t.speaker]))

    session.status = "completed"
    db.commit()

    intake_res = await process_incoming_event(
        db=db,
        project_id=session.project_id,
        source_type="transcript",
        title=f"Итоги Live-созвона #{session.id}",
        raw_text=transcript or "Созвон завершён без реплик.",
        sender=speakers[0] if speakers else "Созвон",
        participants=speakers,
        metadata={"grilling_session_id": session.id},
        om=om,
    )
    return {"session_id": session.id, "status": "completed", "intake_result": intake_res}
