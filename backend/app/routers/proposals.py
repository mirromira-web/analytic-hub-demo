from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents.event_bus import event_bus
from ..connectors.calendar_mock import calendar_provider
from ..connectors.confluence_connector import ConfluenceConnector, confluence_connector
from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..database import get_db
from ..models import ActionProposal, Document, Project
from ..schemas import ProposalApproveRequest, ProposalRejectRequest

router = APIRouter(prefix="/api/proposals", tags=["proposals"])


def _serialize_proposal(p: ActionProposal) -> dict[str, Any]:
    return {
        "id": p.id,
        "project_id": p.project_id,
        "source_agent": p.source_agent,
        "proposal_type": p.proposal_type,
        "title": p.title,
        "rationale": p.rationale,
        "payload": json.loads(p.payload_json or "{}"),
        "citations": json.loads(p.citations_json or "[]"),
        "status": p.status,
        "resolution_note": p.resolution_note,
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "resolved_at": p.resolved_at.isoformat() if p.resolved_at else None,
    }


@router.get("")
def list_proposals(
    project_id: Optional[int] = Query(default=None),
    status: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    stmt = select(ActionProposal).order_by(ActionProposal.id.desc())
    if project_id is not None:
        stmt = stmt.where(ActionProposal.project_id == project_id)
    if status is not None:
        stmt = stmt.where(ActionProposal.status == status)
    rows = db.scalars(stmt).all()
    return [_serialize_proposal(r) for r in rows]


async def execute_proposal_approval(
    db: Session,
    proposal: ActionProposal,
    req: ProposalApproveRequest,
    confluence: Optional[ConfluenceConnector] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    payload = json.loads(proposal.payload_json or "{}")
    overrides = req.overrides or {}
    merged = {**payload, **overrides}
    effect: dict[str, Any] = {}
    conf_client = confluence or confluence_connector
    om_client = om or openmetadata_connector
    project = db.get(Project, proposal.project_id)

    if proposal.proposal_type == "schedule_meeting":
        # Meetings belong strictly in Calendar & Events — NOT in OpenMetadata ontology
        slots = merged.get("slots") or []
        slot_idx = int(merged.get("selected_slot_index", 0))
        if not slots or slot_idx >= len(slots):
            raise HTTPException(status_code=400, detail="Valid slot selection required")
        chosen = slots[slot_idx]
        participants = merged.get("participants") or ["Аналитик"]
        agenda = merged.get("agenda", "")
        booked = calendar_provider.book_meeting(
            db=db,
            project_id=proposal.project_id,
            title=proposal.title,
            agenda=agenda,
            participants=participants,
            start_iso=chosen["start_iso"],
            end_iso=chosen["end_iso"],
        )
        effect = {"booked_count": len(booked), "chosen_slot": chosen, "participants": participants}

    elif proposal.proposal_type == "status_update":
        if project:
            project.status = merged.get("new_status", project.status)
            project.health = merged.get("new_health", project.health)
            db.commit()
            effect = {"project_status": project.status, "project_health": project.health}

    elif proposal.proposal_type in ("openmetadata_patch", "ontology_patch"):
        domain_name = merged.get("domain") or (project.code if project else "PAY-2026")
        key = merged.get("canonical_key") or f"fact_{proposal.id}"
        fqn = merged.get("fqn") or (key if "." in key else f"{domain_name}.glossary.{key}")
        om_type = merged.get("om_entity_type") or (
            "apiEndpoint" if merged.get("entity_type") in ("apiEndpoint", "System") else "glossaryTerm"
        )
        kind = merged.get("fact_kind") or merged.get("entity_type") or "Decision"
        tags = list(merged.get("tags") or [])
        if kind in ("SLA", "Requirement", "Risk", "OpenQuestion", "Decision") and f"FactKind.{kind}" not in tags:
            tags.append(f"FactKind.{kind}")
        props = {**(merged.get("attributes") or {}), "kind": kind, "confidence": float(merged.get("confidence", 0.92))}

        ent = await om_client.upsert_entity(
            entity_type=om_type,
            fqn=fqn,
            domain_name=domain_name,
            display_name=merged.get("title", proposal.title),
            description=merged.get("summary", proposal.rationale),
            owner=merged.get("owner", project.owner if project else "Аналитик"),
            status=merged.get("status", "active"),
            tags=tags,
            custom_properties=props,
            change_description=f"Аппрув предложения #{proposal.id}",
            updated_by="analyst_approved",
            origin_self=True,
        )
        merged["openmetadata_url"] = ent["openmetadata_url"]
        merged["fqn"] = ent["fqn"]
        effect = {
            "openmetadata_entity_id": ent["id"],
            "fqn": ent["fqn"],
            "version": ent["version"],
            "openmetadata_url": ent["openmetadata_url"],
        }

    elif proposal.proposal_type == "publish_confluence_page":
        doc_id = int(merged["document_id"])
        doc = db.get(Document, doc_id)
        if not doc:
            raise HTTPException(status_code=404, detail="Target document not found")
        published_doc = await conf_client.publish_draft_to_confluence(
            db=db,
            doc=doc,
            space_key=merged.get("space_key"),
            labels=merged.get("labels"),
            version_message=f"Опубликовано после аппрува предложения #{proposal.id}",
        )
        merged["confluence_url"] = published_doc.confluence_url
        effect = {
            "document_id": published_doc.id,
            "confluence_page_id": published_doc.confluence_page_id,
            "confluence_version": published_doc.confluence_version,
            "confluence_url": published_doc.confluence_url,
        }

    elif proposal.proposal_type == "update_confluence_page":
        doc_id = int(merged["document_id"])
        doc = db.get(Document, doc_id)
        if not doc:
            raise HTTPException(status_code=404, detail="Target document not found")
        patched_md = merged.get("full_patched_md") or doc.content_md
        version_msg = merged.get("version_message") or f"Автоправка агентом после аппрува #{proposal.id}"
        updated_doc = await conf_client.apply_patch_to_confluence(
            db=db,
            doc=doc,
            full_patched_md=patched_md,
            version_message=version_msg,
        )
        merged["confluence_url"] = updated_doc.confluence_url
        effect = {
            "document_id": updated_doc.id,
            "confluence_page_id": updated_doc.confluence_page_id,
            "confluence_version": updated_doc.confluence_version,
            "confluence_url": updated_doc.confluence_url,
        }

    proposal.payload_json = json.dumps(merged, ensure_ascii=False)
    proposal.status = "approved"
    proposal.resolution_note = req.resolution_note or "Одобрено"
    proposal.resolved_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(proposal)

    event_bus.schedule_ws_broadcast(
        "proposal_resolved",
        {"proposal_id": proposal.id, "status": "approved", "proposal_type": proposal.proposal_type, "effect": effect},
    )
    return {"proposal": _serialize_proposal(proposal), "effect": effect}


@router.post("/{proposal_id}/approve")
async def approve_proposal(
    proposal_id: int,
    req: ProposalApproveRequest = ProposalApproveRequest(),
    db: Session = Depends(get_db),
):
    proposal = db.get(ActionProposal, proposal_id)
    if not proposal:
        raise HTTPException(status_code=404, detail="Proposal not found")
    if proposal.status != "pending":
        raise HTTPException(status_code=400, detail=f"Proposal already {proposal.status}")
    return await execute_proposal_approval(db, proposal, req)


@router.post("/{proposal_id}/reject")
def reject_proposal(
    proposal_id: int,
    req: ProposalRejectRequest = ProposalRejectRequest(),
    db: Session = Depends(get_db),
):
    proposal = db.get(ActionProposal, proposal_id)
    if not proposal:
        raise HTTPException(status_code=404, detail="Proposal not found")
    proposal.status = "rejected"
    proposal.resolution_note = req.reason
    proposal.resolved_at = datetime.now(timezone.utc)
    if proposal.proposal_type == "publish_confluence_page":
        payload = json.loads(proposal.payload_json or "{}")
        doc_id = payload.get("document_id")
        if doc_id:
            doc = db.get(Document, int(doc_id))
            if doc and doc.status == "pending_approval":
                doc.status = "draft"
    db.commit()
    db.refresh(proposal)
    return _serialize_proposal(proposal)
