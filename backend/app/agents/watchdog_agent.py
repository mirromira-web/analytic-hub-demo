from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..connectors.calendar_mock import DEFAULT_PARTICIPANTS, calendar_provider
from ..connectors.confluence_connector import ConfluenceConnector, storage_xhtml_to_markdown
from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..llm.client import llm_client
from ..models import ActionProposal, Document, Project, WatchdogAlert, WatchedDependency
from .doc_agent import create_doc_change_proposal
from .event_bus import event_bus


def _hash_text(txt: str) -> str:
    return hashlib.sha256(txt.encode("utf-8")).hexdigest()


async def _fetch_dependency_snapshot(
    db: Session,
    dep: WatchedDependency,
    confluence: Optional[ConfluenceConnector] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> Optional[str]:
    if dep.source_type in ("openmetadata_domain", "internal_project"):
        om_client = om or openmetadata_connector
        entities = await om_client.list_entities(domain_name=dep.target_ref)
        compact = [
            {
                "id": e["id"],
                "fqn": e["fullyQualifiedName"],
                "title": e["displayName"],
                "desc": e["description"],
                "status": e["status"],
                "v": e["version"],
                "props": e.get("customProperties", {}),
            }
            for e in entities
        ]
        return json.dumps(compact, ensure_ascii=False, sort_keys=True)

    if dep.source_type == "confluence_space":
        client = confluence or ConfluenceConnector()
        pages = await client.list_pages(dep.target_ref)
        compact = [
            {
                "id": p["id"],
                "title": p["title"],
                "version": (p.get("version") or {}).get("number", 1),
                "md": storage_xhtml_to_markdown(((p.get("body") or {}).get("storage") or {}).get("value", "")),
            }
            for p in pages
        ]
        return json.dumps(compact, ensure_ascii=False, sort_keys=True)

    if dep.source_type in ("http_openapi", "http_page", "rss_feed"):
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(dep.target_ref)
            resp.raise_for_status()
            return resp.text[:15000]

    return dep.last_snapshot


async def evaluate_dependency_change(
    db: Session,
    dep: WatchedDependency,
    new_snapshot: str,
    change_hint: str = "",
    changed_entity_id: Optional[int] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> Optional[WatchdogAlert]:
    new_hash = _hash_text(new_snapshot)
    now = datetime.now(timezone.utc)

    if not dep.last_hash:
        dep.last_hash = new_hash
        dep.last_snapshot = new_snapshot
        dep.last_checked_at = now
        db.commit()
        return None

    if dep.last_hash == new_hash:
        dep.last_checked_at = now
        db.commit()
        return None

    prev_snapshot = dep.last_snapshot
    dep.last_hash = new_hash
    dep.last_snapshot = new_snapshot
    dep.status = "changed"
    dep.last_checked_at = now
    db.commit()

    om_client = om or openmetadata_connector
    impacted_nodes: list[dict[str, Any]] = []
    target_om_id = changed_entity_id or dep.linked_node_id
    if target_om_id:
        try:
            impacted_nodes = await om_client.find_downstream_impact(target_om_id, max_hops=3)
        except Exception:
            impacted_nodes = []

    docs = db.scalars(
        select(Document).where(Document.project_id == dep.project_id).order_by(Document.confluence_page_id.isnot(None).desc())
    ).all()
    target_doc = docs[0] if docs else None
    project = db.get(Project, dep.project_id)
    domain_name = project.code if project else "PAY-2026"

    def _fallback() -> dict[str, Any]:
        severity = "critical" if ("deprecated" in new_snapshot.lower() or "breaking" in new_snapshot.lower() or "token_v2" in new_snapshot.lower()) else "high"
        diff_summary = change_hint or "Обнаружено расхождение между предыдущей и новой версией отслеживаемого источника."
        if "payments:token_v2" in new_snapshot and "payments:card_token_v1" in prev_snapshot:
            diff_summary = "Breaking change в OpenMetadata: скоуп `payments:card_token_v1` помечен deprecated, заменён на `payments:token_v2`."
        elif "ttl" in new_snapshot.lower():
            diff_summary = "Изменены параметры TTL / политики безопасности в зависимом источнике."

        doc_patch = None
        if target_doc:
            before = "payments:card_token_v1" if "card_token_v1" in target_doc.content_md else ""
            after = (
                "payments:token_v2"
                if before
                else f"\n- **[Watchdog Update · {dep.name}]:** {diff_summary}\n"
            )
            doc_patch = {
                "section_heading": "Интеграция с AUTH-CORE",
                "before_snippet": before,
                "after_snippet": after,
                "reason": f"Проактивное обновление Confluence после изменения в «{dep.name}»: {diff_summary}",
            }

        return {
            "severity": severity,
            "title": f"Watchdog: изменение в «{dep.name}» влияет на проект",
            "summary": f"Источник «{dep.name}» изменился. Затронуто узлов OpenMetadata Lineage: {len(impacted_nodes)}. {diff_summary}",
            "diff_summary": diff_summary,
            "doc_patch": doc_patch,
            "risk_title": f"Риск из-за изменения {dep.name}",
            "create_meeting": severity == "critical",
        }

    analysis = await llm_client.complete_json(
        system_prompt=(
            "Ты Watchdog-агент системного аналитика. Сравни старую и новую версию зависимости, оцени blast-radius по OpenMetadata Lineage "
            "и предложи проактивные изменения в Confluence-документации и рисках OpenMetadata. Верни JSON: "
            "{\"severity\": \"critical|high|medium|low\", \"title\": str, \"summary\": str, \"diff_summary\": str, "
            "\"doc_patch\": {\"section_heading\": str, \"before_snippet\": str, \"after_snippet\": str, \"reason\": str} | null, "
            "\"risk_title\": str, \"create_meeting\": bool}"
        ),
        user_prompt=(
            f"Зависимость: {dep.name} ({dep.source_type})\n"
            f"Затронутые сущности OpenMetadata Lineage: {json.dumps(impacted_nodes, ensure_ascii=False)}\n"
            f"Старый снимок:\n{prev_snapshot[:2500]}\n\nНовый снимок:\n{new_snapshot[:2500]}"
        ),
        fallback_fn=_fallback,
    )

    alert = WatchdogAlert(
        dependency_id=dep.id,
        project_id=dep.project_id,
        severity=analysis.get("severity", "high"),
        title=analysis.get("title", f"Изменение в {dep.name}"),
        summary=analysis.get("summary", ""),
        diff_summary=analysis.get("diff_summary", ""),
        impacted_nodes_json=json.dumps(impacted_nodes, ensure_ascii=False),
        status="open",
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)

    # Proactive Proposal 1: Update Confluence documentation automatically after approval
    dp = analysis.get("doc_patch")
    if dp and target_doc:
        create_doc_change_proposal(
            db=db,
            doc=target_doc,
            source_agent="watchdog",
            title=f"[Watchdog] Правка в Confluence ({target_doc.title})",
            section_heading=dp.get("section_heading", "Интеграции и зависимости"),
            before_snippet=dp.get("before_snippet", ""),
            after_snippet=dp.get("after_snippet", ""),
            reason=dp.get("reason", alert.diff_summary),
            citations=[f"watchdog_alert:{alert.id}", f"dep:{dep.id}"],
        )

    # Proactive Proposal 2: Register Risk fact in OpenMetadata
    p_risk = ActionProposal(
        project_id=dep.project_id,
        source_agent="watchdog",
        proposal_type="openmetadata_patch",
        title=f"[Watchdog] Зафиксировать риск в OpenMetadata: {analysis.get('risk_title', dep.name)}",
        rationale=alert.diff_summary,
        payload_json=json.dumps(
            {
                "om_entity_type": "glossaryTerm",
                "fact_kind": "Risk",
                "domain": domain_name,
                "fqn": f"{domain_name}.glossary.risk_wd_{alert.id}",
                "canonical_key": f"risk_wd_{alert.id}",
                "title": analysis.get("risk_title", f"Breaking change в {dep.name}"),
                "summary": alert.summary,
                "status": "open",
                "tags": ["FactKind.Risk"],
            },
            ensure_ascii=False,
        ),
        citations_json=json.dumps([f"watchdog_alert:{alert.id}"], ensure_ascii=False),
        status="pending",
    )
    db.add(p_risk)
    db.commit()

    # Proactive Proposal 3: Emergency sync meeting if critical
    if analysis.get("create_meeting"):
        slots = calendar_provider.find_common_slots(db, DEFAULT_PARTICIPANTS[:4], duration_minutes=30)
        p_meet = ActionProposal(
            project_id=dep.project_id,
            source_agent="watchdog",
            proposal_type="schedule_meeting",
            title=f"[Watchdog] Экстренный синк по изменению «{dep.name}»",
            rationale=f"Критическое изменение зависимости: {alert.diff_summary}",
            payload_json=json.dumps(
                {
                    "participants": DEFAULT_PARTICIPANTS[:4],
                    "agenda": f"1. Разбор диффа: {alert.diff_summary}\n2. План миграции затронутых компонентов\n3. Аппрув правок в Confluence и OpenMetadata",
                    "slots": slots,
                    "selected_slot_index": 0,
                },
                ensure_ascii=False,
            ),
            citations_json=json.dumps([f"watchdog_alert:{alert.id}"], ensure_ascii=False),
            status="pending",
        )
        db.add(p_meet)
        db.commit()

    event_bus.schedule_ws_broadcast(
        "watchdog_alert",
        {
            "alert_id": alert.id,
            "project_id": alert.project_id,
            "severity": alert.severity,
            "title": alert.title,
        },
    )
    return alert


async def run_all_checks(
    db: Session,
    confluence: Optional[ConfluenceConnector] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> list[WatchdogAlert]:
    deps = db.scalars(select(WatchedDependency)).all()
    alerts: list[WatchdogAlert] = []
    for dep in deps:
        if dep.source_type == "manual_signal":
            continue
        try:
            snap = await _fetch_dependency_snapshot(db, dep, confluence=confluence, om=om)
            if snap is not None:
                alert = await evaluate_dependency_change(db, dep, snap, om=om)
                if alert:
                    alerts.append(alert)
        except Exception:
            dep.status = "error"
            dep.last_checked_at = datetime.now(timezone.utc)
            db.commit()
    return alerts


async def handle_confluence_webhook(
    db: Session,
    payload: dict[str, Any],
    confluence: Optional[ConfluenceConnector] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    if payload.get("origin") == "self":
        return {"ignored": True, "reason": "self-originated edit"}

    space_key = str(payload.get("space_key", "")).upper()
    page_id = str(payload.get("page_id", ""))
    title = str(payload.get("title", ""))
    body_md = storage_xhtml_to_markdown(str(payload.get("body_html", "")))
    ver = payload.get("version", 1)

    deps = db.scalars(
        select(WatchedDependency).where(
            WatchedDependency.source_type == "confluence_space",
            WatchedDependency.target_ref == space_key,
        )
    ).all()

    alerts_created: list[int] = []
    for dep in deps:
        snap = json.dumps(
            [{"id": page_id, "title": title, "version": ver, "md": body_md}],
            ensure_ascii=False,
            sort_keys=True,
        )
        alert = await evaluate_dependency_change(
            db,
            dep,
            snap,
            change_hint=f"В Confluence ({space_key}) изменена страница «{title}» (v{ver}): {payload.get('version_message', '')}",
            om=om,
        )
        if alert:
            alerts_created.append(alert.id)

    local_doc = db.scalar(select(Document).where(Document.confluence_page_id == page_id))
    if local_doc and local_doc.confluence_version != ver:
        local_doc.status = "outdated"
        db.commit()
        event_bus.schedule_ws_broadcast(
            "confluence_external_edit",
            {"document_id": local_doc.id, "page_id": page_id, "space_key": space_key, "title": title, "version": ver},
        )

    return {"ignored": False, "space_key": space_key, "page_id": page_id, "alerts_created": alerts_created}


async def handle_openmetadata_webhook(
    db: Session,
    payload: dict[str, Any],
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    if payload.get("origin") == "self":
        return {"ignored": True, "reason": "self-originated OpenMetadata edit"}

    domain = str(payload.get("domain", "")).upper()
    fqn = str(payload.get("fqn", ""))
    entity_id = payload.get("entityId")
    ver = payload.get("version", 0.1)
    desc = str(payload.get("description", ""))
    change_desc = str(payload.get("changeDescription", ""))

    deps = db.scalars(
        select(WatchedDependency).where(
            WatchedDependency.source_type.in_(("openmetadata_domain", "internal_project")),
            WatchedDependency.target_ref == domain,
        )
    ).all()

    alerts_created: list[int] = []
    for dep in deps:
        snap = json.dumps(
            [{"fqn": fqn, "version": ver, "desc": desc, "props": payload.get("customProperties", {})}],
            ensure_ascii=False,
            sort_keys=True,
        )
        alert = await evaluate_dependency_change(
            db,
            dep,
            snap,
            change_hint=f"В OpenMetadata ({domain}) изменена сущность {fqn} (v{ver}): {change_desc or desc}",
            changed_entity_id=int(entity_id) if entity_id else None,
            om=om,
        )
        if alert:
            alerts_created.append(alert.id)

    return {"ignored": False, "domain": domain, "fqn": fqn, "alerts_created": alerts_created}
