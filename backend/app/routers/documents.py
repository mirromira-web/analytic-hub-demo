from __future__ import annotations

import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import doc_agent
from ..connectors.confluence_connector import confluence_connector
from ..database import get_db
from ..models import Document, DocumentReview, Project
from ..schemas import (
    DocumentAuditRequest,
    DocumentCreate,
    DocumentGenerateRequest,
    DocumentUpdate,
    InterviewScriptRequest,
    ProposeDocChangeRequest,
    ProposePublishRequest,
)
from ..semantic import rag_service

router = APIRouter(prefix="/api/documents", tags=["documents"])


def _serialize_doc(db: Session, doc: Document) -> dict[str, Any]:
    latest_review = db.scalar(
        select(DocumentReview)
        .where(DocumentReview.document_id == doc.id)
        .order_by(DocumentReview.id.desc())
    )
    return {
        "id": doc.id,
        "project_id": doc.project_id,
        "doc_type": doc.doc_type,
        "title": doc.title,
        "content_md": doc.content_md,
        "status": doc.status,
        "version": doc.version,
        "confluence_space_key": doc.confluence_space_key,
        "confluence_page_id": doc.confluence_page_id,
        "confluence_version": doc.confluence_version,
        "confluence_url": doc.confluence_url,
        "last_synced_at": doc.last_synced_at.isoformat() if doc.last_synced_at else None,
        "updated_at": doc.updated_at.isoformat() if doc.updated_at else None,
        "latest_review": {
            "id": latest_review.id,
            "score": latest_review.score,
            "summary": latest_review.summary,
            "findings": json.loads(latest_review.findings_json or "[]"),
            "created_at": latest_review.created_at.isoformat() if latest_review.created_at else None,
        }
        if latest_review
        else None,
    }


@router.get("")
def list_documents(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    stmt = select(Document).order_by(Document.id.desc())
    if project_id is not None:
        stmt = stmt.where(Document.project_id == project_id)
    docs = db.scalars(stmt).all()
    return [_serialize_doc(db, d) for d in docs]


@router.post("")
def create_document(payload: DocumentCreate, db: Session = Depends(get_db)):
    project = db.get(Project, payload.project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    doc = Document(
        project_id=payload.project_id,
        doc_type=payload.doc_type,
        title=payload.title,
        content_md=payload.content_md,
        status="draft",
        version=1,
        confluence_space_key=(payload.confluence_space_key or project.confluence_space_key).upper(),
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    rag_service.index_document(db, doc)
    return _serialize_doc(db, doc)


@router.put("/{doc_id}")
def update_document(doc_id: int, payload: DocumentUpdate, db: Session = Depends(get_db)):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    if payload.title is not None:
        doc.title = payload.title
    if payload.content_md is not None:
        doc.content_md = payload.content_md
    if payload.confluence_space_key is not None:
        doc.confluence_space_key = payload.confluence_space_key.upper()
    doc.version += 1
    doc.status = "draft"
    db.commit()
    db.refresh(doc)
    rag_service.index_document(db, doc)
    return _serialize_doc(db, doc)


@router.post("/generate")
async def generate_document_draft(payload: DocumentGenerateRequest, db: Session = Depends(get_db)):
    try:
        doc = await doc_agent.generate_draft(
            db=db,
            project_id=payload.project_id,
            doc_type=payload.doc_type,
            title=payload.title,
            instructions=payload.instructions,
            confluence_space_key=payload.confluence_space_key,
        )
        return _serialize_doc(db, doc)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/{doc_id}/audit")
async def audit_document_draft(
    doc_id: int,
    payload: DocumentAuditRequest = DocumentAuditRequest(),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    await doc_agent.audit_draft(db, doc, override_content_md=payload.content_md)
    db.refresh(doc)
    return _serialize_doc(db, doc)


@router.post("/{doc_id}/propose-publish")
def propose_publish_to_confluence(
    doc_id: int,
    payload: ProposePublishRequest = ProposePublishRequest(),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    proposal = doc_agent.create_publish_proposal(
        db=db,
        doc=doc,
        space_key=payload.space_key,
        labels=payload.labels,
        rationale=payload.rationale,
    )
    return {"proposal_id": proposal.id, "status": proposal.status, "title": proposal.title}


@router.post("/{doc_id}/propose-change")
def propose_change_in_confluence(
    doc_id: int,
    payload: ProposeDocChangeRequest,
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    proposal = doc_agent.create_doc_change_proposal(
        db=db,
        doc=doc,
        source_agent="doc_audit",
        title=f"Изменить в Confluence ({doc.title}): {payload.section_heading or 'Правка'}",
        section_heading=payload.section_heading,
        before_snippet=payload.before_snippet,
        after_snippet=payload.after_snippet,
        reason=payload.reason,
        citations=payload.citations,
        full_patched_md=payload.full_patched_md,
    )
    return {"proposal_id": proposal.id, "status": proposal.status, "title": proposal.title}


@router.post("/sync-confluence")
async def sync_from_confluence(project_id: int = Query(...), db: Session = Depends(get_db)):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        synced = await confluence_connector.sync_space_to_project(db, project.id, project.confluence_space_key)
        return {"synced_count": len(synced), "documents": [_serialize_doc(db, d) for d in synced]}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Confluence sync error: {exc}")


@router.post("/interview-script")
async def create_interview_script(payload: InterviewScriptRequest, db: Session = Depends(get_db)):
    try:
        return await doc_agent.generate_interview_script(
            db=db,
            project_id=payload.project_id,
            stakeholder_name=payload.stakeholder_name,
            focus_topic=payload.focus_topic,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
