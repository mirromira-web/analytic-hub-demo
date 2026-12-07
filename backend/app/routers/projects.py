from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..connectors.openmetadata_connector import openmetadata_connector
from ..database import get_db
from ..models import ActionProposal, Document, IncomingEvent, Project, WatchdogAlert
from ..schemas import ProjectCreate
from ..semantic import rag_service

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.get("")
async def list_projects(db: Session = Depends(get_db)):
    projects = db.scalars(select(Project).order_by(Project.id.asc())).all()
    om_counts: dict[str, int] = {}
    try:
        all_om = await openmetadata_connector.list_entities()
        for e in all_om:
            d = (e.get("domain") or {}).get("name", "")
            om_counts[d] = om_counts.get(d, 0) + 1
    except Exception:
        pass

    out = []
    for p in projects:
        pending_props = db.scalar(
            select(func.count(ActionProposal.id)).where(
                ActionProposal.project_id == p.id, ActionProposal.status == "pending"
            )
        ) or 0
        open_alerts = db.scalar(
            select(func.count(WatchdogAlert.id)).where(
                WatchdogAlert.project_id == p.id, WatchdogAlert.status == "open"
            )
        ) or 0
        docs_count = db.scalar(
            select(func.count(Document.id)).where(Document.project_id == p.id)
        ) or 0
        events_count = db.scalar(
            select(func.count(IncomingEvent.id)).where(IncomingEvent.project_id == p.id)
        ) or 0
        unread_events = db.scalar(
            select(func.count(IncomingEvent.id)).where(
                IncomingEvent.project_id == p.id, IncomingEvent.is_read.is_(False)
            )
        ) or 0
        out.append(
            {
                "id": p.id,
                "code": p.code,
                "name": p.name,
                "description": p.description,
                "status": p.status,
                "health": p.health,
                "owner": p.owner,
                "confluence_space_key": p.confluence_space_key,
                "summary": p.summary,
                "updated_at": p.updated_at.isoformat() if p.updated_at else None,
                "metrics": {
                    "pending_proposals": pending_props,
                    "open_tasks": pending_props,
                    "open_alerts": open_alerts,
                    "documents": docs_count,
                    "ontology_nodes": om_counts.get(p.code, 0),
                    "events": events_count,
                    "unread_events": unread_events,
                },
            }
        )
    return out


@router.post("")
async def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    existing = db.scalar(select(Project).where(Project.code == payload.code.upper()))
    if existing:
        raise HTTPException(status_code=409, detail="Project code already exists")
    p = Project(
        code=payload.code.upper(),
        name=payload.name,
        description=payload.description,
        owner=payload.owner,
        confluence_space_key=payload.confluence_space_key.upper(),
        summary=payload.description,
    )
    db.add(p)
    db.commit()
    db.refresh(p)
    try:
        await openmetadata_connector.upsert_entity(
            entity_type="glossaryTerm",
            fqn=f"{p.code}.glossary.overview",
            domain_name=p.code,
            display_name=f"{p.code}: {p.name}",
            description=p.description,
            owner=p.owner,
            status="active",
        )
    except Exception:
        pass
    return {"id": p.id, "code": p.code, "name": p.name}


@router.get("/{project_id}/search")
async def search_project_context(
    project_id: int,
    q: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    proj = db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return await rag_service.retrieve_context_async(db, query=q, project_id=project_id, top_k=8)
