from __future__ import annotations

import json
import re
from typing import Any, Optional

from sqlalchemy.orm import Session

from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..llm.client import llm_client
from ..models import ActionProposal, Document, DocumentReview, Project
from ..semantic import rag_service
from .event_bus import event_bus


def _replace_or_append_section(md: str, heading: str, before_snippet: str, after_snippet: str) -> str:
    if before_snippet and before_snippet in md:
        return md.replace(before_snippet, after_snippet, 1)
    if heading and heading in md:
        pattern = re.compile(rf"({re.escape(heading)}[^\n]*\n)", re.MULTILINE)
        if pattern.search(md):
            return pattern.sub(rf"\1\n{after_snippet}\n", md, count=1)
    heading_line = f"\n\n## {heading}" if heading else "\n\n## Актуализация требований"
    return f"{md.rstrip()}{heading_line}\n{after_snippet}\n"


def create_doc_change_proposal(
    db: Session,
    doc: Document,
    source_agent: str,
    title: str,
    section_heading: str,
    before_snippet: str,
    after_snippet: str,
    reason: str,
    citations: Optional[list[str]] = None,
    full_patched_md: Optional[str] = None,
) -> ActionProposal:
    patched = full_patched_md or _replace_or_append_section(
        doc.content_md, section_heading, before_snippet, after_snippet
    )
    payload = {
        "document_id": doc.id,
        "document_title": doc.title,
        "confluence_page_id": doc.confluence_page_id,
        "confluence_space_key": doc.confluence_space_key,
        "confluence_url": doc.confluence_url,
        "section_heading": section_heading,
        "before_snippet": before_snippet,
        "after_snippet": after_snippet,
        "full_patched_md": patched,
        "version_message": f"[{source_agent}] {reason}",
    }
    proposal = ActionProposal(
        project_id=doc.project_id,
        source_agent=source_agent,
        proposal_type="update_confluence_page",
        title=title,
        rationale=reason,
        payload_json=json.dumps(payload, ensure_ascii=False),
        citations_json=json.dumps(citations or [], ensure_ascii=False),
        status="pending",
    )
    db.add(proposal)
    db.commit()
    db.refresh(proposal)
    event_bus.schedule_ws_broadcast(
        "proposal_created",
        {
            "proposal_id": proposal.id,
            "project_id": proposal.project_id,
            "proposal_type": proposal.proposal_type,
            "title": proposal.title,
        },
    )
    return proposal


def create_publish_proposal(
    db: Session,
    doc: Document,
    space_key: Optional[str] = None,
    labels: Optional[list[str]] = None,
    rationale: str = "Публикация согласованного черновика в Confluence",
) -> ActionProposal:
    target_space = (space_key or doc.confluence_space_key or "PAY").upper()
    doc.status = "pending_approval"
    db.commit()

    payload = {
        "document_id": doc.id,
        "document_title": doc.title,
        "space_key": target_space,
        "labels": labels or [doc.doc_type.lower()],
        "confluence_page_id": doc.confluence_page_id,
        "preview_excerpt": doc.content_md[:600],
    }
    proposal = ActionProposal(
        project_id=doc.project_id,
        source_agent="doc_agent",
        proposal_type="publish_confluence_page",
        title=f"Опубликовать в Confluence ({target_space}): {doc.title}",
        rationale=rationale,
        payload_json=json.dumps(payload, ensure_ascii=False),
        citations_json=json.dumps([f"doc:{doc.id}"], ensure_ascii=False),
        status="pending",
    )
    db.add(proposal)
    db.commit()
    db.refresh(proposal)
    event_bus.schedule_ws_broadcast(
        "proposal_created",
        {
            "proposal_id": proposal.id,
            "project_id": proposal.project_id,
            "proposal_type": proposal.proposal_type,
            "title": proposal.title,
        },
    )
    return proposal


async def generate_draft(
    db: Session,
    project_id: int,
    doc_type: str = "FRD",
    title: Optional[str] = None,
    instructions: str = "",
    confluence_space_key: Optional[str] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> Document:
    om_client = om or openmetadata_connector
    project = db.get(Project, project_id)
    if not project:
        raise ValueError("Project not found")

    ctx = await rag_service.retrieve_context_async(
        db,
        query=f"{project.name} {doc_type} требования SLA архитектура риски {instructions}",
        project_id=project_id,
        top_k=8,
        om_client=om_client,
    )
    try:
        gaps = await om_client.detect_gaps(project.code)
    except Exception:
        gaps = []
    doc_title = title or f"{project.code} — Черновик {doc_type}"

    def _fallback() -> dict[str, Any]:
        nodes = ctx["nodes"]
        terms = [n for n in nodes if n["entity_type"] == "glossaryTerm" and n.get("fact_kind") != "Risk"]
        risks = [n for n in nodes if n.get("fact_kind") == "Risk" or "FactKind.Risk" in (n.get("tags") or [])]
        apis = [n for n in nodes if n["entity_type"] == "apiEndpoint"]

        req_lines = "\n".join(
            f"- **{r['title']}** (`{r['status']}`, `[om:{r['fqn']}]`): {r['summary']}" for r in terms
        ) or "- Требуется уточнить функциональные требования [OPEN QUESTION]"
        risk_lines = "\n".join(
            f"- **{r['title']}** (`[om:{r['fqn']}]`): {r['summary']}" for r in risks
        ) or "- Риски в OpenMetadata не зафиксированы"
        api_lines = "\n".join(
            f"- **{a['title']}** (`[om:{a['fqn']}]`, v{a['version']}): {a['summary']}" for a in apis
        ) or "- API-контракты не привязаны"
        gap_lines = "\n".join(
            f"- [OPEN QUESTION] {g['title']} — {g['description']}" for g in gaps
        ) or "- Открытых пробелов нет"

        cites = ", ".join(ch["citation"] for ch in ctx["chunks"][:4])
        md = (
            f"# {doc_title}\n\n"
            f"> Черновик создан в **Analytic HUB** для публикации в Confluence (`{confluence_space_key or project.confluence_space_key}`).\n"
            f"> Онтология: **OpenMetadata** (домен `{project.code}`) · RAG-источники: {cites or 'события проекта'}\n\n"
            f"## 1. Контекст и цель ({project.code})\n"
            f"{project.description or project.summary}\n\n"
            f"{f'**Дополнительные вводные:** {instructions}' if instructions else ''}\n\n"
            f"## 2. Требования, SLA и бизнес-термины (из OpenMetadata)\n{req_lines}\n\n"
            f"## 3. Системные API и зависимости (Lineage)\n{api_lines}\n\n"
            f"## 4. Риски\n{risk_lines}\n\n"
            f"## 5. Открытые вопросы перед аппрувом в Confluence\n{gap_lines}\n"
        )
        return {"title": doc_title, "content_md": md}

    result = await llm_client.complete_json(
        system_prompt=(
            "Ты ведущий системный аналитик. Составь структурированный черновик документа в Markdown "
            "на русском языке строго по фактам OpenMetadata и RAG. Обязательно ставь ссылки [om:FQN] / [ev:ID] "
            "и помечай пробелы тегом [OPEN QUESTION]. Верни JSON {\"title\": str, \"content_md\": str}."
        ),
        user_prompt=f"Тип документа: {doc_type}\nИнструкции: {instructions}\n\n{ctx['context_text']}",
        fallback_fn=_fallback,
    )

    doc = Document(
        project_id=project_id,
        doc_type=doc_type,
        title=result.get("title") or doc_title,
        content_md=result.get("content_md") or _fallback()["content_md"],
        status="draft",
        version=1,
        confluence_space_key=(confluence_space_key or project.confluence_space_key).upper(),
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    rag_service.index_document(db, doc)
    return doc


async def audit_draft(
    db: Session,
    doc: Document,
    override_content_md: Optional[str] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> DocumentReview:
    om_client = om or openmetadata_connector
    content = override_content_md if override_content_md is not None else doc.content_md
    if override_content_md is not None and override_content_md != doc.content_md:
        doc.content_md = override_content_md
        doc.version += 1
        if doc.confluence_page_id:
            doc.status = "draft"
        db.commit()
        db.refresh(doc)

    ctx = await rag_service.retrieve_context_async(
        db, query=f"{doc.title}\n{content[:600]}", project_id=doc.project_id, top_k=8, om_client=om_client
    )
    proj = db.get(Project, doc.project_id)
    try:
        gaps = await om_client.detect_gaps(proj.code) if proj else []
    except Exception:
        gaps = []

    def _fallback() -> dict[str, Any]:
        findings: list[dict[str, Any]] = []
        low_doc = content.lower()
        context_all = ctx["context_text"].lower()

        doc_sla = re.findall(r"99\.\d+%", content)
        ctx_sla = re.findall(r"99\.\d+%", ctx["context_text"])
        if doc_sla and ctx_sla:
            if "99.9%" in ctx_sla and "99.5%" in doc_sla:
                findings.append(
                    {
                        "id": "f_sla_conflict",
                        "severity": "high",
                        "category": "contradiction",
                        "quote": "99.5%",
                        "issue": "В тексте указан устаревший SLA 99.5%, тогда как в OpenMetadata и последних источниках зафиксирован SLA 99.9%.",
                        "source_citation": "[om:PAY-2026.glossary.sla_availability]",
                        "suggested_replacement": "99.9%",
                        "section_heading": "Нефункциональные требования (SLA)",
                    }
                )
            elif "99.0%" in doc_sla and "99.5%" in ctx_sla:
                findings.append(
                    {
                        "id": "f_sla_downgrade",
                        "severity": "high",
                        "category": "contradiction",
                        "quote": "99.0%",
                        "issue": "Указанный SLA 99.0% противоречит базовому SLA 99.5% в OpenMetadata и Confluence.",
                        "source_citation": "[om:PAY-2026.glossary.sla_availability]",
                        "suggested_replacement": "99.5%",
                        "section_heading": "Нефункциональные требования (SLA)",
                    }
                )

        if "card_token_v1" in low_doc and ("token_v2" in context_all or "deprecated" in context_all):
            findings.append(
                {
                    "id": "f_scope_deprecated",
                    "severity": "critical",
                    "category": "outdated_fact",
                    "quote": "payments:card_token_v1",
                    "issue": "Используется устаревший скоуп `payments:card_token_v1` — в OpenMetadata (AUTH-CORE.sso.oauth_token_v1) он заменён на `payments:token_v2`.",
                    "source_citation": "[om:AUTH-CORE.sso.oauth_token_v1]",
                    "suggested_replacement": "payments:token_v2",
                    "section_heading": "Интеграция с AUTH-CORE",
                }
            )

        if ("pci_dss" in context_all or "fz_152" in context_all or "152-фз" in context_all) and "152-фз" not in low_doc:
            findings.append(
                {
                    "id": "f_missing_compliance",
                    "severity": "medium",
                    "category": "missing_requirement",
                    "quote": "",
                    "issue": "В OpenMetadata проставлены теги Compliance (PCI DSS 4.0 / 152-ФЗ), но они не отражены в документе.",
                    "source_citation": "[om:Compliance.FZ_152]",
                    "suggested_replacement": "\n- **Регуляторика:** Соответствие требованиям PCI DSS 4.0 и 152-ФЗ (локализация ПДн и токенизация карт).\n",
                    "section_heading": "Регуляторные требования",
                }
            )

        for g in gaps[:2]:
            if g["title"].split(":")[-1].strip().lower() not in low_doc:
                findings.append(
                    {
                        "id": f"f_gap_{g['node_id']}",
                        "severity": g["severity"],
                        "category": "unaddressed_risk" if g["kind"] == "unmitigated_risk" else "ambiguity",
                        "quote": "",
                        "issue": f"{g['title']}: {g['description']}",
                        "source_citation": f"[om:{g.get('fqn', g['node_id'])}]",
                        "suggested_replacement": f"\n- **[OPEN QUESTION]** {g['title']} — {g['description']}\n",
                        "section_heading": "Открытые вопросы и риски",
                    }
                )

        score = max(25, 100 - len(findings) * 15)
        summary = (
            f"Найдено замечаний: {len(findings)}. "
            + ("Требуются правки перед публикацией в Confluence." if findings else "Серьёзных расхождений с OpenMetadata и RAG не найдено.")
        )
        return {"score": score, "summary": summary, "findings": findings}

    res = await llm_client.complete_json(
        system_prompt=(
            "Ты строгий технический ревьюер документации аналитика. Сверь черновик с онтологией OpenMetadata и RAG. "
            "Верни JSON {\"score\": int 0..100, \"summary\": str, \"findings\": ["
            "{\"id\": str, \"severity\": \"critical|high|medium|low\", "
            "\"category\": \"contradiction|outdated_fact|missing_requirement|unaddressed_risk|ambiguity\", "
            "\"quote\": str, \"issue\": str, \"source_citation\": str, \"suggested_replacement\": str, \"section_heading\": str}]}"
        ),
        user_prompt=f"=== ДОКУМЕНТ ({doc.title}) ===\n{content}\n\n{ctx['context_text']}",
        fallback_fn=_fallback,
    )

    review = DocumentReview(
        document_id=doc.id,
        summary=res.get("summary", ""),
        findings_json=json.dumps(res.get("findings", []), ensure_ascii=False),
        score=int(res.get("score", 80)),
    )
    db.add(review)
    db.commit()
    db.refresh(review)
    return review


async def generate_interview_script(
    db: Session,
    project_id: int,
    stakeholder_name: str,
    focus_topic: str = "",
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    om_client = om or openmetadata_connector
    project = db.get(Project, project_id)
    if not project:
        raise ValueError("Project not found")

    try:
        gaps = await om_client.detect_gaps(project.code)
    except Exception:
        gaps = []
    ctx = await rag_service.retrieve_context_async(
        db, query=f"{project.name} {stakeholder_name} {focus_topic}", project_id=project_id, top_k=6, om_client=om_client
    )

    def _fallback() -> dict[str, Any]:
        questions = []
        for idx, g in enumerate(gaps[:5], start=1):
            questions.append(
                {
                    "order": idx,
                    "question": f"По пункту из OpenMetadata «{g['title']}»: {g['description']} Какое финальное решение и критерий приёмки фиксируем?",
                    "goal": f"Закрыть пробел ({g['kind']})",
                    "follow_up": "Какие метрики/сроки подтверждают выполнение и кто ответственный владелец?",
                    "related_fqn": g.get("fqn"),
                }
            )
        if not questions:
            questions.append(
                {
                    "order": 1,
                    "question": f"Какие ограничения по SLA, безопасности и срокам критичны со стороны «{stakeholder_name}»?",
                    "goal": "Подтвердить границы и приоритеты",
                    "follow_up": "Есть ли скрытые зависимости от смежных сервисов в OpenMetadata?",
                    "related_fqn": None,
                }
            )
        return {
            "title": f"Сценарий интервью: {project.code} × {stakeholder_name}",
            "objective": focus_topic or "Снятие открытых вопросов из OpenMetadata, валидация SLA/рисков и обновление Confluence.",
            "duration_minutes": 45,
            "agenda": [
                "0–5 мин: Синхронизация по текущему статусу и целям",
                "5–30 мин: Разбор открытых вопросов и противоречий из OpenMetadata и писем",
                "30–40 мин: Проверка рисков и зависимостей (Lineage)",
                "40–45 мин: Фиксация договорённостей в Decision Log (Confluence)",
            ],
            "questions": questions,
            "watch_out_for": [
                "Проверяйте соответствие устных договорённостей текущим фактам в OpenMetadata и страницам Confluence.",
                "Любое изменение SLA или API-скоупа должно получить владельца и дату.",
            ],
        }

    return await llm_client.complete_json(
        system_prompt=(
            "Составь сценарий интервью системного аналитика со стейкхолдером на русском языке по пробелам OpenMetadata. "
            "Верни JSON: {\"title\": str, \"objective\": str, \"duration_minutes\": int, \"agenda\": [str], "
            "\"questions\": [{\"order\": int, \"question\": str, \"goal\": str, \"follow_up\": str}], \"watch_out_for\": [str]}"
        ),
        user_prompt=f"Стейкхолдер: {stakeholder_name}\nФокус: {focus_topic}\nПробелы OpenMetadata: {json.dumps(gaps, ensure_ascii=False)}\n{ctx['context_text']}",
        fallback_fn=_fallback,
    )
