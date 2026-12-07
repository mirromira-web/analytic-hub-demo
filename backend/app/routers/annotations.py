from __future__ import annotations

import json
import time
from collections import defaultdict
from typing import Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import UIAnnotation
from ..schemas import AnnotationCreateRequest, AnnotationSyncRequest

router = APIRouter(prefix="/api/annotations", tags=["annotations"])


def _safe_rect(raw: str) -> dict[str, float]:
    try:
        parsed = json.loads(raw or "{}")
        return {
            "left": float(parsed.get("left", 0.0)),
            "top": float(parsed.get("top", 0.0)),
            "width": float(parsed.get("width", 0.0)),
            "height": float(parsed.get("height", 0.0)),
        }
    except Exception:
        return {"left": 0.0, "top": 0.0, "width": 0.0, "height": 0.0}


def _serialize_annotation(row: UIAnnotation, number: int) -> dict:
    return {
        "id": row.client_id,
        "serverId": row.id,
        "number": number,
        "authorId": row.author_id,
        "authorName": row.author_name,
        "screenKey": row.screen_key,
        "screenLabel": row.screen_label,
        "region": row.region,
        "regionLabel": row.region_label,
        "targetLabel": row.target_label,
        "rect": _safe_rect(row.rect_json),
        "scrollAtCapture": row.scroll_at_capture,
        "comment": row.comment,
        "createdAt": row.created_at.isoformat() if row.created_at else None,
    }


def _build_authors_summary(rows: list[UIAnnotation]) -> list[dict]:
    grouped: dict[tuple[str, str], dict] = {}
    for r in rows:
        key = (r.author_id, r.author_name)
        iso = r.created_at.isoformat() if r.created_at else None
        if key not in grouped:
            grouped[key] = {
                "authorId": r.author_id,
                "authorName": r.author_name,
                "count": 0,
                "lastAt": iso,
            }
        grouped[key]["count"] += 1
        if iso and (grouped[key]["lastAt"] is None or iso > grouped[key]["lastAt"]):
            grouped[key]["lastAt"] = iso
    return sorted(grouped.values(), key=lambda x: (-x["count"], x["authorName"].lower()))


def _format_grouped_export(rows: list[UIAnnotation]) -> str:
    if not rows:
        return ""
    by_author: dict[tuple[str, str], list[UIAnnotation]] = defaultdict(list)
    for r in rows:
        by_author[(r.author_id, r.author_name)].append(r)

    lines: list[str] = ["Собранные комментарии коллег по Analytic HUB:"]
    for (_, author_name), items in by_author.items():
        lines.append("")
        lines.append(f"=== {author_name} ({len(items)} комм.) ===")
        for idx, item in enumerate(items, start=1):
            ts = item.created_at.strftime("%d.%m %H:%M") if item.created_at else ""
            ts_part = f" ({ts})" if ts else ""
            lines.append(
                f"{idx}.{ts_part} [Экран: {item.screen_label} | {item.region_label} | {item.target_label}] — {item.comment}"
            )
    return "\n".join(lines)


def _upsert_annotation(db: Session, payload: AnnotationCreateRequest) -> UIAnnotation:
    comment = (payload.comment or "").strip()
    if not comment:
        raise HTTPException(status_code=400, detail="Комментарий не может быть пустым")
    author_name = (payload.author_name or "").strip() or "Аноним"
    author_id = (payload.author_id or "").strip() or f"anon_{author_name.lower()}"
    client_id = (payload.client_id or "").strip() or f"ann_{int(time.time() * 1000)}_{uuid4().hex[:6]}"
    rect_json = json.dumps(payload.rect.model_dump(), ensure_ascii=False)

    existing = db.scalar(select(UIAnnotation).where(UIAnnotation.client_id == client_id))
    if existing is not None:
        existing.author_id = author_id
        existing.author_name = author_name
        existing.screen_key = payload.screen_key
        existing.screen_label = payload.screen_label
        existing.region = payload.region
        existing.region_label = payload.region_label
        existing.target_label = payload.target_label
        existing.rect_json = rect_json
        existing.scroll_at_capture = payload.scroll_at_capture
        existing.comment = comment
        return existing

    row = UIAnnotation(
        client_id=client_id,
        author_id=author_id,
        author_name=author_name,
        screen_key=payload.screen_key,
        screen_label=payload.screen_label,
        region=payload.region,
        region_label=payload.region_label,
        target_label=payload.target_label,
        rect_json=rect_json,
        scroll_at_capture=payload.scroll_at_capture,
        comment=comment,
    )
    db.add(row)
    return row


def _filter_rows(
    all_rows: list[UIAnnotation],
    author_id: Optional[str] = None,
    author_name: Optional[str] = None,
) -> list[UIAnnotation]:
    rows = all_rows
    if author_id:
        rows = [r for r in rows if r.author_id == author_id]
    if author_name:
        needle = author_name.strip().lower()
        rows = [r for r in rows if r.author_name.strip().lower() == needle]
    return rows


@router.get("")
def list_annotations(
    author_id: Optional[str] = Query(default=None),
    author_name: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    all_rows = db.scalars(select(UIAnnotation).order_by(UIAnnotation.created_at.asc(), UIAnnotation.id.asc())).all()
    filtered = _filter_rows(all_rows, author_id=author_id, author_name=author_name)
    return {
        "annotations": [_serialize_annotation(r, idx + 1) for idx, r in enumerate(filtered)],
        "authors": _build_authors_summary(all_rows),
        "total": len(filtered),
    }


@router.post("")
def create_annotation(payload: AnnotationCreateRequest, db: Session = Depends(get_db)):
    row = _upsert_annotation(db, payload)
    db.commit()
    db.refresh(row)
    total = len(db.scalars(select(UIAnnotation.id)).all())
    return _serialize_annotation(row, total)


@router.post("/sync")
def sync_annotations(payload: AnnotationSyncRequest, db: Session = Depends(get_db)):
    for item in payload.items:
        if not (item.comment or "").strip():
            continue
        _upsert_annotation(db, item)
    db.commit()
    all_rows = db.scalars(select(UIAnnotation).order_by(UIAnnotation.created_at.asc(), UIAnnotation.id.asc())).all()
    return {
        "annotations": [_serialize_annotation(r, idx + 1) for idx, r in enumerate(all_rows)],
        "authors": _build_authors_summary(all_rows),
        "total": len(all_rows),
    }


@router.get("/export")
def export_annotations(
    author_id: Optional[str] = Query(default=None),
    format: Literal["text", "json"] = Query(default="text"),
    db: Session = Depends(get_db),
):
    all_rows = db.scalars(select(UIAnnotation).order_by(UIAnnotation.created_at.asc(), UIAnnotation.id.asc())).all()
    filtered = _filter_rows(all_rows, author_id=author_id)
    serialized = [_serialize_annotation(r, idx + 1) for idx, r in enumerate(filtered)]
    by_author: dict[str, list[dict]] = defaultdict(list)
    for item in serialized:
        by_author[item["authorName"]].append(item)

    return {
        "format": format,
        "text": _format_grouped_export(filtered),
        "total": len(filtered),
        "authors_count": len(by_author),
        "annotations": serialized,
        "by_author": dict(by_author),
    }


@router.delete("/{annotation_key}")
def delete_single_annotation(annotation_key: str, db: Session = Depends(get_db)):
    row = db.scalar(select(UIAnnotation).where(UIAnnotation.client_id == annotation_key))
    if row is None and annotation_key.isdigit():
        row = db.get(UIAnnotation, int(annotation_key))
    if row is None:
        raise HTTPException(status_code=404, detail="Annotation not found")
    db.delete(row)
    db.commit()
    return {"deleted": True}


@router.delete("")
def clear_annotations(
    author_id: Optional[str] = Query(default=None),
    confirm_all: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    if not author_id and not confirm_all:
        raise HTTPException(status_code=400, detail="Specify author_id or confirm_all=true")
    stmt = select(UIAnnotation)
    if author_id:
        stmt = stmt.where(UIAnnotation.author_id == author_id)
    rows = db.scalars(stmt).all()
    count = len(rows)
    for r in rows:
        db.delete(r)
    db.commit()
    return {"deleted_count": count}
