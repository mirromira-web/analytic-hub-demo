from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..connectors.openmetadata_connector import openmetadata_connector
from ..database import get_db
from ..models import Project
from ..schemas import EdgeUpsert, NodeUpsert

router = APIRouter(prefix="/api/ontology", tags=["ontology"])


class TagCreateBody(BaseModel):
    name: str


@router.get("/graph")
async def get_ontology_graph(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    domain_name: Optional[str] = None
    if project_id is not None:
        proj = db.get(Project, project_id)
        if proj:
            domain_name = proj.code
    try:
        return await openmetadata_connector.get_unified_graph(domain_name=domain_name)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"OpenMetadata unavailable: {exc}")


@router.get("/nodes/{entity_id}/history")
async def get_node_history(entity_id: int):
    try:
        return await openmetadata_connector.get_entity_versions(entity_id)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"OpenMetadata error: {exc}")


@router.get("/nodes/{entity_id}/impact")
async def get_node_impact(entity_id: int, max_hops: int = Query(default=3, ge=1, le=5)):
    return await openmetadata_connector.find_downstream_impact(entity_id, max_hops=max_hops)


@router.get("/gaps/{project_id}")
async def get_project_gaps(project_id: int, db: Session = Depends(get_db)):
    proj = db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return await openmetadata_connector.detect_gaps(proj.code)


@router.post("/nodes")
async def upsert_ontology_node(payload: NodeUpsert, db: Session = Depends(get_db)):
    proj = db.get(Project, payload.project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    fqn = payload.canonical_key if "." in payload.canonical_key else f"{proj.code}.glossary.{payload.canonical_key}"
    om_type = "apiEndpoint" if payload.entity_type in ("apiEndpoint", "System", "API") else "glossaryTerm"
    node = await openmetadata_connector.upsert_entity(
        entity_type=om_type,
        fqn=fqn,
        domain_name=proj.code,
        display_name=payload.title,
        description=payload.summary,
        owner=payload.owner,
        status=payload.status,
        tags=payload.tags,
        custom_properties={**payload.attributes, "confidence": payload.confidence},
        change_description=payload.change_reason,
        updated_by="analyst",
    )
    return {"node": node, "changed": True}


@router.post("/edges")
async def upsert_ontology_edge(payload: EdgeUpsert):
    try:
        return await openmetadata_connector.add_lineage(
            from_entity_id=payload.source_node_id,
            to_entity_id=payload.target_node_id,
            description=payload.description or payload.relation_type,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/classifications/{classification_name}/tags")
async def add_classification_tag(classification_name: str, payload: TagCreateBody):
    return await openmetadata_connector.ensure_tag(classification_name, payload.name)
