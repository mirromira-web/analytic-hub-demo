from __future__ import annotations

import json
import re
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..connectors.calendar_mock import DEFAULT_PARTICIPANTS, calendar_provider
from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..llm.client import llm_client
from ..models import ActionProposal, Document, IncomingEvent, Project
from ..semantic import rag_service
from .doc_agent import create_doc_change_proposal
from .event_bus import event_bus


def _detect_project(db: Session, requested_project_id: Optional[int], text: str) -> Project:
    if requested_project_id is not None:
        proj = db.get(Project, requested_project_id)
        if proj:
            return proj
    projects = db.scalars(select(Project)).all()
    low = text.lower()
    for p in projects:
        if p.code.lower() in low or p.name.lower() in low:
            return p
    if projects:
        return projects[0]
    raise ValueError("No projects exist in workspace")


def _extract_participants(raw_text: str, sender: str, explicit_participants: list[str]) -> list[str]:
    people = list(explicit_participants)
    if sender:
        people.append(sender)
    low = f"{sender} {raw_text}".lower()
    for kn in DEFAULT_PARTICIPANTS:
        surname_or_role = kn.split("(")[0].strip().lower()
        first_word = surname_or_role.split()[0]
        if first_word in low or surname_or_role in low:
            people.append(kn)
    if "архитект" in low:
        people.append("Дмитрий Соколов (Архитектор)")
    if "продакт" in low or "po" in low or "анна" in low:
        people.append("Анна Волкова (PO)")
    if "иб" in low or "безопас" in low or "игорь" in low:
        people.append("Игорь Морозов (ИБ)")
    if "sso" in low or "елена" in low:
        people.append("Елена Ким (Техлид SSO)")
    return list(dict.fromkeys([p for p in people if p.strip()]))


async def process_incoming_event(
    db: Session,
    project_id: Optional[int],
    source_type: str,
    title: str,
    raw_text: str,
    sender: str = "",
    participants: Optional[list[str]] = None,
    metadata: Optional[dict[str, Any]] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    om_client = om or openmetadata_connector
    project = _detect_project(db, project_id, f"{title}\n{raw_text}")
    part_list = _extract_participants(raw_text, sender, participants or [])

    event = IncomingEvent(
        project_id=project.id,
        source_type=source_type,
        title=title,
        sender=sender,
        participants_json=json.dumps(part_list, ensure_ascii=False),
        raw_text=raw_text,
        metadata_json=json.dumps(metadata or {}, ensure_ascii=False),
        status="processing",
    )
    db.add(event)
    db.commit()
    db.refresh(event)

    ctx = await rag_service.retrieve_context_async(
        db, query=f"{title}\n{raw_text[:500]}", project_id=project.id, top_k=6, om_client=om_client
    )

    def _fallback() -> dict[str, Any]:
        low = f"{title}\n{raw_text}".lower()
        new_tags: list[dict[str, str]] = []
        om_facts: list[dict[str, Any]] = []
        status_change: Optional[dict[str, Any]] = None
        meeting_needed = False
        meeting_title = f"Синхронизация по {project.code}: {title[:60]}"
        meeting_agenda = "1. Разбор входящего контекста\n2. Согласование решений и ответственных\n3. Фиксация сроков"
        doc_update: Optional[dict[str, Any]] = None

        if any(k in low for k in ("152-фз", "pci dss", "регулятор", "compliance", "закон")):
            new_tags.append({"classification": "Compliance", "tag": "FZ_152"})
            new_tags.append({"classification": "Compliance", "tag": "PCI_DSS_4_0"})
            om_facts.append(
                {
                    "om_entity_type": "glossaryTerm",
                    "fqn": f"{project.code}.glossary.compliance_pci_152fz",
                    "title": "Комплаенс PCI DSS 4.0 и 152-ФЗ",
                    "summary": "Обязательная локализация ПДн по 152-ФЗ и сертификация токенизации PCI DSS 4.0 до релиза.",
                    "status": "approved",
                    "tags": ["Compliance.PCI_DSS_4_0", "Compliance.FZ_152", "FactKind.Requirement"],
                    "attributes": {"kind": "Requirement", "frameworks": ["PCI DSS 4.0", "152-ФЗ"], "confidence": 0.92},
                }
            )

        if any(k in low for k in ("3ds", "токениз", "риск", "блокер", "задерж", "угроз")):
            om_facts.append(
                {
                    "om_entity_type": "glossaryTerm",
                    "fqn": f"{project.code}.glossary.risk_3ds_tokenization",
                    "title": "Риск: Несогласованная схема токенизации 3DS",
                    "summary": f"Источник ({sender or source_type}): требуется утверждение схемы ротации токенов с ИБ до пятницы.",
                    "status": "open",
                    "tags": ["FactKind.Risk", "Compliance.PCI_DSS_4_0"],
                    "attributes": {"kind": "Risk", "owner": sender or "Игорь Морозов (ИБ)", "confidence": 0.88},
                }
            )
            status_change = {
                "new_status": "attention_required",
                "new_health": "yellow",
                "reason": "Выявлен блокер/риск по токенизации и комплаенсу, требуется согласование с ИБ.",
            }

        sla_matches = re.findall(r"99\.\d+%", raw_text)
        if sla_matches:
            sla_val = sla_matches[-1]
            om_facts.append(
                {
                    "om_entity_type": "glossaryTerm",
                    "fqn": f"{project.code}.glossary.sla_availability",
                    "title": f"Целевой SLA доступности = {sla_val}",
                    "summary": f"Во входящем источнике зафиксирован SLA {sla_val}.",
                    "status": "approved",
                    "tags": ["FactKind.SLA"],
                    "attributes": {"kind": "SLA", "value": sla_val, "acceptance_criteria": f"Uptime >= {sla_val} за 30 дней", "confidence": 0.94},
                }
            )
            if sla_val != "99.5%":
                doc_update = {
                    "section_heading": "Нефункциональные требования (SLA)",
                    "before_snippet": "99.5%",
                    "after_snippet": sla_val,
                    "reason": f"Во входящем источнике «{title}» SLA повышен с 99.5% до {sla_val}.",
                }

        if any(k in low for k in ("встреч", "созвон", "синк", "обсудить", "слот", "согласовать", "пятниц")):
            meeting_needed = True
            if "3ds" in low or "токениз" in low:
                meeting_title = f"[{project.code}] Согласование схемы токенизации 3DS и требований ИБ"
                meeting_agenda = (
                    "1. Разбор замечаний ИБ по хранению и TTL токенов 3DS\n"
                    "2. Выбор схемы ротации ключей с архитектором\n"
                    "3. Фиксация дедлайна и обновление ТЗ в Confluence"
                )

        if not om_facts:
            om_facts.append(
                {
                    "om_entity_type": "glossaryTerm",
                    "fqn": f"{project.code}.glossary.oq_event_{event.id}",
                    "title": f"Открытый вопрос: {title[:75]}",
                    "summary": raw_text[:240],
                    "status": "open",
                    "tags": ["FactKind.OpenQuestion"],
                    "attributes": {"kind": "OpenQuestion", "confidence": 0.8},
                }
            )

        summary = f"Обработано событие ({source_type}): обновлено фактов в OpenMetadata — {len(om_facts)}."
        if meeting_needed:
            summary += " Обнаружен запрос на встречу — подобраны свободные слоты."
        return {
            "summary": summary,
            "dynamic_tags": new_tags,
            "openmetadata_facts": om_facts,
            "status_change": status_change,
            "meeting_needed": meeting_needed,
            "meeting_title": meeting_title,
            "meeting_agenda": meeting_agenda,
            "doc_update": doc_update,
        }

    extraction = await llm_client.complete_json(
        system_prompt=(
            "Ты ИИ-агент приёма потоков информации. Извлеки факты предметной области для OpenMetadata "
            "(apiEndpoint или glossaryTerm с тегами FactKind/Compliance), нужду во встрече и изменение статуса проекта. "
            "ВСТРЕЧИ В OPENMETADATA НЕ ДОБАВЛЯТЬ. Верни JSON: "
            "{\"summary\": str, \"dynamic_tags\": [{\"classification\": str, \"tag\": str}], "
            "\"openmetadata_facts\": [{\"om_entity_type\": \"apiEndpoint|glossaryTerm\", \"fqn\": str, \"title\": str, \"summary\": str, \"status\": str, \"tags\": [str], \"attributes\": dict}], "
            "\"status_change\": {\"new_status\": str, \"new_health\": \"green|yellow|red\", \"reason\": str} | null, "
            "\"meeting_needed\": bool, \"meeting_title\": str, \"meeting_agenda\": str, "
            "\"doc_update\": {\"section_heading\": str, \"before_snippet\": str, \"after_snippet\": str, \"reason\": str} | null}"
        ),
        user_prompt=f"Проект (Domain): {project.code} ({project.name})\nИсточник: {source_type} от {sender}\nЗаголовок: {title}\nТекст:\n{raw_text}\n\n{ctx['context_text']}",
        fallback_fn=_fallback,
    )

    # 1. Dynamic tags in OpenMetadata
    added_tags: list[str] = []
    for dt in extraction.get("dynamic_tags") or []:
        try:
            await om_client.ensure_tag(dt["classification"], dt["tag"])
            added_tags.append(f"{dt['classification']}.{dt['tag']}")
        except Exception:
            pass

    # 2. Upsert entities directly into OpenMetadata (Source of Truth for facts/terms/APIs)
    upserted_om_ids: list[int] = []
    for fact in extraction.get("openmetadata_facts") or []:
        try:
            ent = await om_client.upsert_entity(
                entity_type=fact.get("om_entity_type", "glossaryTerm"),
                fqn=fact.get("fqn") or f"{project.code}.glossary.ev_{event.id}",
                domain_name=project.code,
                display_name=fact["title"],
                description=fact.get("summary", ""),
                owner=sender or project.owner,
                status=fact.get("status", "active"),
                tags=fact.get("tags") or [],
                custom_properties={**(fact.get("attributes") or {}), "source_event": f"ev:{event.id}"},
                change_description=f"Из события #{event.id}: {title}",
                updated_by="intake_agent",
                origin_self=True,
            )
            upserted_om_ids.append(ent["id"])
        except Exception:
            pass

    # 3. Index event into Hybrid RAG
    rag_service.index_event(db, event, node_ids=upserted_om_ids)

    proposals_created: list[ActionProposal] = []

    # 4. Project status update proposal
    sc = extraction.get("status_change")
    if sc and (sc.get("new_health") != project.health or sc.get("new_status") != project.status):
        p_status = ActionProposal(
            project_id=project.id,
            source_agent="intake",
            proposal_type="status_update",
            title=f"Обновить статус {project.code}: {project.health} → {sc.get('new_health', 'yellow')}",
            rationale=sc.get("reason", "Изменение статуса по итогам входящего потока"),
            payload_json=json.dumps(
                {
                    "old_status": project.status,
                    "new_status": sc.get("new_status", project.status),
                    "old_health": project.health,
                    "new_health": sc.get("new_health", "yellow"),
                },
                ensure_ascii=False,
            ),
            citations_json=json.dumps([f"ev:{event.id}"], ensure_ascii=False),
            status="pending",
        )
        db.add(p_status)
        db.commit()
        db.refresh(p_status)
        proposals_created.append(p_status)

    # 5. Meeting scheduling proposal (Calendar only, never in OpenMetadata)
    if extraction.get("meeting_needed"):
        slots = calendar_provider.find_common_slots(db, part_list, duration_minutes=45)
        p_meet = ActionProposal(
            project_id=project.id,
            source_agent="intake",
            proposal_type="schedule_meeting",
            title=extraction.get("meeting_title") or f"Назначить встречу по {project.code}",
            rationale=f"Запрос встречи из «{title}». Подобраны {len(slots)} общих свободных слота для всех участников.",
            payload_json=json.dumps(
                {
                    "participants": part_list,
                    "agenda": extraction.get("meeting_agenda", ""),
                    "slots": slots,
                    "selected_slot_index": 0,
                },
                ensure_ascii=False,
            ),
            citations_json=json.dumps([f"ev:{event.id}"], ensure_ascii=False),
            status="pending",
        )
        db.add(p_meet)
        db.commit()
        db.refresh(p_meet)
        proposals_created.append(p_meet)

    # 6. Confluence document change proposal
    du = extraction.get("doc_update")
    if du:
        target_doc = db.scalar(
            select(Document)
            .where(Document.project_id == project.id)
            .order_by(Document.confluence_page_id.isnot(None).desc(), Document.id.asc())
        )
        if target_doc:
            p_doc = create_doc_change_proposal(
                db=db,
                doc=target_doc,
                source_agent="intake",
                title=f"Обновить Confluence ({target_doc.title}): {du.get('section_heading', 'Требования')}",
                section_heading=du.get("section_heading", ""),
                before_snippet=du.get("before_snippet", ""),
                after_snippet=du.get("after_snippet", ""),
                reason=du.get("reason", "Актуализация по итогам входящего события"),
                citations=[f"ev:{event.id}"],
            )
            proposals_created.append(p_doc)

    event.processed_summary = extraction.get("summary", "Обработано")
    event.status = "processed"
    db.commit()
    db.refresh(event)

    for pr in proposals_created:
        event_bus.schedule_ws_broadcast(
            "proposal_created",
            {
                "proposal_id": pr.id,
                "project_id": pr.project_id,
                "proposal_type": pr.proposal_type,
                "title": pr.title,
            },
        )

    return {
        "event_id": event.id,
        "project_id": project.id,
        "summary": event.processed_summary,
        "dynamic_tags_added": added_tags,
        "openmetadata_entities_updated": len(upserted_om_ids),
        "proposals_created": [p.id for p in proposals_created],
    }
