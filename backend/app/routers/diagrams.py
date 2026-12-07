from __future__ import annotations

import json
import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..connectors.openmetadata_connector import openmetadata_connector
from ..connectors.seed_templates import INITIAL_DIAGRAMS, get_initial_diagram
from ..database import get_db
from ..models import Document, Project, ProjectDiagram
from ..schemas import (
    DiagramAiGenerateRequest,
    DiagramInsertConfluenceRequest,
    DiagramSaveRequest,
)
from ..semantic import rag_service

router = APIRouter(prefix="/api/diagrams", tags=["diagrams"])


def _serialize_diagram(rec: ProjectDiagram, project_code: str) -> dict:
    return {
        "id": rec.id,
        "project_id": rec.project_id,
        "project_code": project_code,
        "notation": rec.notation,
        "title": rec.title,
        "data": json.loads(rec.data_json or "{}"),
        "updated_at": rec.updated_at.isoformat() if rec.updated_at else None,
    }


@router.get("")
def list_diagrams(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    stmt = select(ProjectDiagram).order_by(ProjectDiagram.project_id.asc(), ProjectDiagram.id.asc())
    if project_id is not None:
        stmt = stmt.where(ProjectDiagram.project_id == project_id)
    rows = db.scalars(stmt).all()
    proj_map = {p.id: p.code for p in db.scalars(select(Project)).all()}
    return [_serialize_diagram(r, proj_map.get(r.project_id, "")) for r in rows]


@router.put("/{project_id}/{notation}")
def save_diagram(
    project_id: int,
    notation: str,
    payload: DiagramSaveRequest,
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if notation not in ("bpmn", "uml_sequence", "uml_class", "uml_state"):
        raise HTTPException(status_code=400, detail="Unsupported diagram notation")

    rec = db.scalar(
        select(ProjectDiagram).where(
            ProjectDiagram.project_id == project_id,
            ProjectDiagram.notation == notation,
        )
    )
    data = dict(payload.data)
    data["title"] = payload.title
    if rec is None:
        rec = ProjectDiagram(
            project_id=project_id,
            notation=notation,
            title=payload.title,
            data_json=json.dumps(data, ensure_ascii=False),
        )
        db.add(rec)
    else:
        rec.title = payload.title
        rec.data_json = json.dumps(data, ensure_ascii=False)
    db.commit()
    db.refresh(rec)
    return _serialize_diagram(rec, project.code)


@router.post("/{project_id}/{notation}/ai-generate")
async def ai_generate_diagram(
    project_id: int,
    notation: str,
    payload: DiagramAiGenerateRequest = DiagramAiGenerateRequest(),
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if notation not in ("bpmn", "uml_sequence", "uml_class", "uml_state"):
        raise HTTPException(status_code=400, detail="Unsupported diagram notation")

    rec = db.scalar(
        select(ProjectDiagram).where(
            ProjectDiagram.project_id == project_id,
            ProjectDiagram.notation == notation,
        )
    )
    if rec:
        diag = json.loads(rec.data_json or "{}")
    else:
        diag = get_initial_diagram(project.code, notation)

    om_nodes: list[dict] = []
    try:
        graph = await openmetadata_connector.get_unified_graph(project.code)
        om_nodes = graph.get("nodes") or []
    except Exception:
        om_nodes = []

    p = (payload.prompt or "").lower()
    suffix_id = hex(int(time.time() * 1000))[-5:]

    if "онтолог" in p or notation == "uml_class":
        if notation == "uml_class" and om_nodes:
            diag["title"] = f"{project.code} · Авто-модель по онтологии OpenMetadata ({len(om_nodes)} узлов)"
            nodes = []
            for idx, om in enumerate(om_nodes[:9]):
                fact_kind = om.get("fact_kind") or om.get("entity_type") or "Entity"
                kind = "entity" if "risk" in fact_kind.lower() else ("interface" if om.get("entity_type") == "apiEndpoint" else "component")
                short_title = (om.get("title") or om.get("fqn") or "Node").split("·")[-1].strip()[:24]
                tags = ", ".join(om.get("tags") or []) or "OpenMetadata"
                accent = "#DC2626" if kind == "entity" else ("#2563EB" if idx == 0 else "#059669")
                nodes.append(
                    {
                        "id": f"om_c_{idx}",
                        "kind": kind,
                        "stereotype": f"«{fact_kind}»",
                        "label": short_title,
                        "x": 70 + (idx % 3) * 330,
                        "y": 55 + (idx // 3) * 235,
                        "width": 255,
                        "attrs": f"+ status: {om.get('status', 'active')}\n+ version: v{om.get('version', 0.1)}",
                        "methods": f"+ tags: {tags[:28]}",
                        "accent": accent,
                        "omLink": om.get("fqn") or str(om.get("id")),
                    }
                )
            diag["nodes"] = nodes
            diag["edges"] = [
                {
                    "id": f"om_e_{idx}",
                    "from": "om_c_0",
                    "to": f"om_c_{idx + 1}",
                    "label": f"lineage {idx + 1}",
                    "rel": "dependency",
                }
                for idx in range(max(0, len(nodes) - 1))
            ]
        elif notation == "bpmn":
            diag.setdefault("nodes", []).append(
                {
                    "id": f"ai_om_{suffix_id}",
                    "type": "serviceTask",
                    "label": "Проверка OpenMetadata",
                    "subtitle": f"{len(om_nodes)} узлов онтологии",
                    "x": 540,
                    "y": 280,
                    "accent": "#2563EB",
                    "omLink": (om_nodes[0].get("fqn") if om_nodes else ""),
                }
            )
    elif any(k in p for k in ("монитор", "sla", "алерт", "watchdog")):
        if notation == "bpmn":
            nid = f"ai_mon_{suffix_id}"
            om_ref = om_nodes[0].get("fqn") if om_nodes else ""
            diag.setdefault("nodes", []).append(
                {
                    "id": nid,
                    "type": "serviceTask",
                    "label": "Watchdog SLA 99.9%",
                    "subtitle": "Алерт при >1800 мс",
                    "x": 605,
                    "y": 410,
                    "accent": "#DC2626",
                    "omLink": om_ref or "",
                }
            )
            nodes_list = diag.get("nodes") or []
            if len(nodes_list) >= 3:
                diag.setdefault("edges", []).append(
                    {
                        "id": f"ai_ed_{suffix_id}",
                        "from": nodes_list[2]["id"],
                        "to": nid,
                        "label": "метрика p95",
                        "style": "dashed",
                    }
                )
        elif notation == "uml_sequence":
            diag.setdefault("fragments", []).append(
                {
                    "id": f"ai_fr_{suffix_id}",
                    "kind": "alt",
                    "label": "SLA > 1800ms -> Watchdog",
                    "x": 280,
                    "y": 240,
                    "width": 360,
                    "height": 120,
                }
            )
        else:
            diag.setdefault("nodes", []).append(
                {
                    "id": f"ai_st_{suffix_id}",
                    "kind": "state",
                    "label": "WatchdogAlert",
                    "subtitle": "SLA 99.9% Check",
                    "x": 480,
                    "y": 270,
                    "accent": "#DC2626",
                    "omLink": "",
                }
            )
    else:
        if project.code in INITIAL_DIAGRAMS:
            diag = get_initial_diagram(project.code, notation)

    new_title = diag.get("title") or f"{project.code} · {notation.upper()}"
    if rec is None:
        rec = ProjectDiagram(
            project_id=project_id,
            notation=notation,
            title=new_title,
            data_json=json.dumps(diag, ensure_ascii=False),
        )
        db.add(rec)
    else:
        rec.title = new_title
        rec.data_json = json.dumps(diag, ensure_ascii=False)
    db.commit()
    db.refresh(rec)

    return {
        "diagram": _serialize_diagram(rec, project.code),
        "status_message": f"AI обновил схему ({notation.upper()}) для {project.code} на основе онтологии и контекста ТЗ.",
    }


@router.post("/{project_id}/{notation}/insert-confluence")
def insert_diagram_into_confluence(
    project_id: int,
    notation: str,
    payload: DiagramInsertConfluenceRequest,
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    doc = db.get(Document, payload.document_id)
    if not doc or doc.project_id != project_id:
        raise HTTPException(status_code=404, detail="Target document not found")

    inserted = json.loads(doc.inserted_diagrams_json or "[]")
    from datetime import datetime, timezone

    item = {
        "id": f"ins_{int(time.time() * 1000)}",
        "title": payload.title,
        "notation": notation,
        "notationLabel": payload.notation_label,
        "svgHtml": payload.svg_html,
        "mermaid": payload.mermaid,
        "insertedAt": datetime.now(timezone.utc).strftime("%H:%M"),
    }
    inserted.append(item)
    doc.inserted_diagrams_json = json.dumps(inserted, ensure_ascii=False)

    mermaid_section = f"\n\n### {payload.title} ({payload.notation_label})\n```mermaid\n{payload.mermaid}\n```"
    if "## Встроенные архитектурные схемы" not in (doc.content_md or ""):
        doc.content_md = (doc.content_md or "").rstrip() + "\n\n## Встроенные архитектурные схемы" + mermaid_section
    else:
        doc.content_md = (doc.content_md or "").rstrip() + mermaid_section

    doc.version += 1
    if doc.status == "published":
        doc.status = "draft"
    db.commit()
    db.refresh(doc)
    rag_service.index_document(db, doc)

    return {
        "inserted_diagram": item,
        "document": {
            "id": doc.id,
            "title": doc.title,
            "version": doc.version,
            "status": doc.status,
            "inserted_diagrams": inserted,
        },
    }
