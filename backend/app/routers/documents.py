from __future__ import annotations

import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import doc_agent
from ..connectors.confluence_connector import confluence_connector
from ..database import get_db
from ..models import ActionProposal, Document, DocumentReview, Project
from ..schemas import (
    DocBlockDecisionRequest,
    DocumentAuditRequest,
    DocumentCreate,
    DocumentGenerateRequest,
    DocumentPublishDirectRequest,
    DocumentUpdate,
    InterviewScriptRequest,
    ProposeDocChangeRequest,
    ProposePublishRequest,
)
from ..semantic import rag_service

router = APIRouter(prefix="/api/documents", tags=["documents"])


def _assemble_markdown_from_blocks(blocks: list[dict[str, Any]], inserted_diagrams: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for b in blocks:
        btype = b.get("type", "plain")
        heading = b.get("heading") or ""
        if btype == "plain":
            parts.append(f"## {heading}\n{b.get('text', '')}".strip())
        else:
            dec = b.get("decision")
            mid = b.get("delText", "") if dec == "rejected" else b.get("insText", "")
            body = f"{b.get('prefix', '')}{mid}{b.get('suffix', '')}"
            parts.append(f"## {heading}\n{body}".strip())
    if inserted_diagrams:
        diag_lines = ["## Встроенные архитектурные схемы"]
        for d in inserted_diagrams:
            diag_lines.append(f"### {d.get('title', 'Схема')} ({d.get('notationLabel', '')})\n```mermaid\n{d.get('mermaid', '')}\n```")
        parts.append("\n\n".join(diag_lines))
    return "\n\n".join(p for p in parts if p)


def _serialize_doc(db: Session, doc: Document) -> dict[str, Any]:
    latest_review = db.scalar(
        select(DocumentReview)
        .where(DocumentReview.document_id == doc.id)
        .order_by(DocumentReview.id.desc())
    )
    blocks = json.loads(doc.blocks_json or "[]")
    inserted_diagrams = json.loads(doc.inserted_diagrams_json or "[]")
    pending_edits_count = sum(1 for b in blocks if b.get("type") == "suggest" and not b.get("decision"))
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
        "folder_name": doc.folder_name or "Документация",
        "parent_doc_id": doc.parent_doc_id,
        "sort_order": doc.sort_order,
        "is_diagram_default": bool(doc.is_diagram_default),
        "blocks": blocks,
        "inserted_diagrams": inserted_diagrams,
        "pending_edits_count": pending_edits_count,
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
    stmt = select(Document).order_by(Document.sort_order.asc(), Document.id.asc())
    if project_id is not None:
        stmt = stmt.where(Document.project_id == project_id)
    docs = db.scalars(stmt).all()
    return [_serialize_doc(db, d) for d in docs]


@router.get("/tree")
def get_documents_tree(project_id: int = Query(...), db: Session = Depends(get_db)):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    docs = db.scalars(
        select(Document)
        .where(Document.project_id == project_id)
        .order_by(Document.sort_order.asc(), Document.id.asc())
    ).all()
    folders_map: dict[str, list[dict[str, Any]]] = {}
    folder_order: list[str] = []
    total_pending = 0
    impacted_pages = 0

    for d in docs:
        sd = _serialize_doc(db, d)
        fname = sd["folder_name"]
        if fname not in folders_map:
            folders_map[fname] = []
            folder_order.append(fname)
        folders_map[fname].append(sd)
        total_pending += sd["pending_edits_count"]
        has_suggest = any(b.get("type") == "suggest" for b in sd["blocks"])
        if sd["pending_edits_count"] > 0 or has_suggest or len(sd["inserted_diagrams"]) > 0:
            impacted_pages += 1

    folders = [
        {
            "name": fname,
            "pending_count": sum(p["pending_edits_count"] for p in folders_map[fname]),
            "pages": folders_map[fname],
        }
        for fname in folder_order
    ]
    return {
        "project_id": project.id,
        "project_code": project.code,
        "space_key": project.confluence_space_key,
        "folders": folders,
        "total_pages": len(docs),
        "impacted_pages": impacted_pages,
        "pending_edits": total_pending,
    }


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


@router.post("/{doc_id}/blocks/{block_id}/decision")
def decide_document_block(
    doc_id: int,
    block_id: str,
    payload: DocBlockDecisionRequest,
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    blocks = json.loads(doc.blocks_json or "[]")
    found = False
    for b in blocks:
        if b.get("id") == block_id:
            b["decision"] = payload.decision
            found = True
            break
    if not found:
        raise HTTPException(status_code=404, detail="Block not found")
    inserted = json.loads(doc.inserted_diagrams_json or "[]")
    doc.blocks_json = json.dumps(blocks, ensure_ascii=False)
    assembled = _assemble_markdown_from_blocks(blocks, inserted)
    if assembled:
        doc.content_md = assembled
    doc.status = "draft"
    db.commit()
    db.refresh(doc)
    rag_service.index_document(db, doc)
    return _serialize_doc(db, doc)


@router.post("/{doc_id}/accept-all")
def accept_all_document_blocks(doc_id: int, db: Session = Depends(get_db)):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    blocks = json.loads(doc.blocks_json or "[]")
    for b in blocks:
        if b.get("type") == "suggest" and not b.get("decision"):
            b["decision"] = "accepted"
    inserted = json.loads(doc.inserted_diagrams_json or "[]")
    doc.blocks_json = json.dumps(blocks, ensure_ascii=False)
    assembled = _assemble_markdown_from_blocks(blocks, inserted)
    if assembled:
        doc.content_md = assembled
    doc.status = "draft"
    db.commit()
    db.refresh(doc)
    rag_service.index_document(db, doc)
    return _serialize_doc(db, doc)


@router.post("/project/{project_id}/accept-all")
def accept_all_project_blocks(project_id: int, db: Session = Depends(get_db)):
    docs = db.scalars(
        select(Document).where(Document.project_id == project_id).order_by(Document.sort_order.asc(), Document.id.asc())
    ).all()
    for doc in docs:
        blocks = json.loads(doc.blocks_json or "[]")
        changed = False
        for b in blocks:
            if b.get("type") == "suggest" and not b.get("decision"):
                b["decision"] = "accepted"
                changed = True
        if changed:
            inserted = json.loads(doc.inserted_diagrams_json or "[]")
            doc.blocks_json = json.dumps(blocks, ensure_ascii=False)
            assembled = _assemble_markdown_from_blocks(blocks, inserted)
            if assembled:
                doc.content_md = assembled
            doc.status = "draft"
    db.commit()
    return [_serialize_doc(db, d) for d in docs]


@router.post("/{doc_id}/publish-direct")
async def publish_document_direct(
    doc_id: int,
    payload: DocumentPublishDirectRequest = DocumentPublishDirectRequest(),
    db: Session = Depends(get_db),
):
    doc = db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    if payload.content_md is not None:
        doc.content_md = payload.content_md
        doc.version += 1
    else:
        blocks = json.loads(doc.blocks_json or "[]")
        if blocks:
            for b in blocks:
                if b.get("type") == "suggest" and not b.get("decision"):
                    b["decision"] = "accepted"
            doc.blocks_json = json.dumps(blocks, ensure_ascii=False)
            inserted = json.loads(doc.inserted_diagrams_json or "[]")
            assembled = _assemble_markdown_from_blocks(blocks, inserted)
            if assembled:
                doc.content_md = assembled
        doc.version += 1
    db.commit()
    db.refresh(doc)

    try:
        doc = await confluence_connector.publish_draft_to_confluence(
            db=db,
            doc=doc,
            space_key=payload.space_key or doc.confluence_space_key,
            version_message=payload.version_message,
        )
    except Exception:
        doc.status = "published"
        db.commit()
        db.refresh(doc)
        rag_service.index_document(db, doc)

    # Resolve pending review_confluence_tree proposal for this project if no pending blocks remain
    proj_docs = db.scalars(select(Document).where(Document.project_id == doc.project_id)).all()
    remaining_pending = 0
    for d in proj_docs:
        for b in json.loads(d.blocks_json or "[]"):
            if b.get("type") == "suggest" and not b.get("decision"):
                remaining_pending += 1
    if remaining_pending == 0:
        from datetime import datetime, timezone

        tree_props = db.scalars(
            select(ActionProposal).where(
                ActionProposal.project_id == doc.project_id,
                ActionProposal.proposal_type == "review_confluence_tree",
                ActionProposal.status == "pending",
            )
        ).all()
        for tp in tree_props:
            tp.status = "approved"
            tp.resolution_note = "Опубликовано в Confluence"
            tp.resolved_at = datetime.now(timezone.utc)
        db.commit()

    return _serialize_doc(db, doc)
