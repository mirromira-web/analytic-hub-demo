from __future__ import annotations

import json
from collections import deque
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import (
    OntologyEdge,
    OntologyEntityType,
    OntologyNode,
    OntologyNodeVersion,
    OntologyRelationType,
    Project,
)

BASE_ENTITY_TYPES: list[dict[str, Any]] = [
    {"key": "Project", "label": "Проект", "color": "#6366f1", "description": "Корневой проект или инициатива"},
    {"key": "Stakeholder", "label": "Стейкхолдер", "color": "#06b6d4", "description": "Заказчик, архитектор, владелец продукта, ИБ"},
    {"key": "Requirement", "label": "Требование", "color": "#3b82f6", "description": "Функциональное или нефункциональное требование"},
    {"key": "Decision", "label": "Решение", "color": "#10b981", "description": "Принятое архитектурное или бизнес-решение"},
    {"key": "Risk", "label": "Риск", "color": "#ef4444", "description": "Технический, регуляторный или сроковый риск"},
    {"key": "System", "label": "Система / Сервис", "color": "#8b5cf6", "description": "Внутренний или внешний программный компонент"},
    {"key": "Dependency", "label": "Зависимость", "color": "#f59e0b", "description": "Контракт или интеграция между проектами/системами"},
    {"key": "Milestone", "label": "Веха", "color": "#14b8a6", "description": "Контрольная точка или релиз"},
    {"key": "OpenQuestion", "label": "Открытый вопрос", "color": "#f97316", "description": "Незакрытый пробел в требованиях"},
    {"key": "Meeting", "label": "Встреча", "color": "#ec4899", "description": "Согласованная встреча или созвон"},
    {"key": "Artifact", "label": "Артефакт / Документ", "color": "#64748b", "description": "Спецификация, FRD, BRD, страница Confluence"},
    {"key": "ExternalSource", "label": "Внешний источник", "color": "#a855f7", "description": "Отслеживаемый внешний API, регуляторика или документ"},
]

BASE_RELATION_TYPES: list[dict[str, str]] = [
    {"key": "OWNS", "label": "Владеет / отвечает"},
    {"key": "DEPENDS_ON", "label": "Зависит от"},
    {"key": "AFFECTS", "label": "Влияет на"},
    {"key": "IMPLEMENTS", "label": "Реализует"},
    {"key": "BLOCKS", "label": "Блокирует"},
    {"key": "RAISES", "label": "Поднимает вопрос/риск"},
    {"key": "RESOLVES", "label": "Закрывает"},
    {"key": "PARTICIPATES_IN", "label": "Участвует в"},
    {"key": "DOCUMENTS", "label": "Документирует"},
]


def seed_base_schema(db: Session) -> None:
    existing_entities = {
        r.key for r in db.scalars(select(OntologyEntityType)).all()
    }
    for item in BASE_ENTITY_TYPES:
        if item["key"] not in existing_entities:
            db.add(
                OntologyEntityType(
                    key=item["key"],
                    label=item["label"],
                    description=item["description"],
                    color=item["color"],
                    attributes_schema_json=json.dumps({}, ensure_ascii=False),
                    is_dynamic=False,
                    created_by="system",
                )
            )

    existing_rels = {
        r.key for r in db.scalars(select(OntologyRelationType)).all()
    }
    for item in BASE_RELATION_TYPES:
        if item["key"] not in existing_rels:
            db.add(
                OntologyRelationType(
                    key=item["key"],
                    label=item["label"],
                    description=item["label"],
                    is_dynamic=False,
                    created_by="system",
                )
            )
    db.commit()


def ensure_entity_type(
    db: Session,
    key: str,
    label: Optional[str] = None,
    description: str = "",
    color: str = "#eab308",
    attributes_schema: Optional[dict[str, Any]] = None,
    is_dynamic: bool = True,
    created_by: str = "agent",
) -> OntologyEntityType:
    existing = db.scalar(select(OntologyEntityType).where(OntologyEntityType.key == key))
    if existing:
        return existing
    et = OntologyEntityType(
        key=key,
        label=label or key,
        description=description or f"Динамически добавленный тип сущности: {key}",
        color=color,
        attributes_schema_json=json.dumps(attributes_schema or {}, ensure_ascii=False),
        is_dynamic=is_dynamic,
        created_by=created_by,
    )
    db.add(et)
    db.commit()
    db.refresh(et)
    return et


def ensure_relation_type(
    db: Session,
    key: str,
    label: Optional[str] = None,
    description: str = "",
    is_dynamic: bool = True,
    created_by: str = "agent",
) -> OntologyRelationType:
    clean_key = key.strip().upper().replace(" ", "_")
    existing = db.scalar(select(OntologyRelationType).where(OntologyRelationType.key == clean_key))
    if existing:
        return existing
    rt = OntologyRelationType(
        key=clean_key,
        label=label or clean_key,
        description=description or clean_key,
        is_dynamic=is_dynamic,
        created_by=created_by,
    )
    db.add(rt)
    db.commit()
    db.refresh(rt)
    return rt


def upsert_node(
    db: Session,
    project_id: int,
    entity_type: str,
    canonical_key: str,
    title: str,
    summary: str = "",
    status: str = "active",
    confidence: float = 0.9,
    attributes: Optional[dict[str, Any]] = None,
    source_refs: Optional[list[str]] = None,
    change_reason: str = "Обновление онтологии",
    changed_by: str = "agent",
) -> tuple[OntologyNode, bool]:
    ensure_entity_type(db, entity_type, is_dynamic=True, created_by=changed_by)

    node = db.scalar(
        select(OntologyNode).where(
            OntologyNode.project_id == project_id,
            OntologyNode.entity_type == entity_type,
            OntologyNode.canonical_key == canonical_key,
        )
    )
    attrs = attributes or {}
    refs = source_refs or []

    if node is None:
        node = OntologyNode(
            project_id=project_id,
            entity_type=entity_type,
            canonical_key=canonical_key,
            title=title,
            summary=summary,
            status=status,
            confidence=confidence,
            version=1,
            attributes_json=json.dumps(attrs, ensure_ascii=False),
            source_refs_json=json.dumps(refs, ensure_ascii=False),
        )
        db.add(node)
        db.flush()
        db.add(
            OntologyNodeVersion(
                node_id=node.id,
                version=1,
                title=title,
                summary=summary,
                status=status,
                confidence=confidence,
                attributes_json=node.attributes_json,
                source_refs_json=node.source_refs_json,
                change_reason=change_reason,
                changed_by=changed_by,
            )
        )
        db.commit()
        db.refresh(node)
        return node, True

    old_attrs = json.loads(node.attributes_json or "{}")
    merged_attrs = {**old_attrs, **attrs}
    old_refs = json.loads(node.source_refs_json or "[]")
    merged_refs = list(dict.fromkeys(old_refs + refs))

    changed = (
        node.title != title
        or (summary and node.summary != summary)
        or node.status != status
        or abs(node.confidence - confidence) > 1e-4
        or old_attrs != merged_attrs
    )
    if not changed:
        if old_refs != merged_refs:
            node.source_refs_json = json.dumps(merged_refs, ensure_ascii=False)
            db.commit()
            db.refresh(node)
        return node, False

    node.version += 1
    node.title = title
    if summary:
        node.summary = summary
    node.status = status
    node.confidence = confidence
    node.attributes_json = json.dumps(merged_attrs, ensure_ascii=False)
    node.source_refs_json = json.dumps(merged_refs, ensure_ascii=False)

    db.add(
        OntologyNodeVersion(
            node_id=node.id,
            version=node.version,
            title=node.title,
            summary=node.summary,
            status=node.status,
            confidence=node.confidence,
            attributes_json=node.attributes_json,
            source_refs_json=node.source_refs_json,
            change_reason=change_reason,
            changed_by=changed_by,
        )
    )
    db.commit()
    db.refresh(node)
    return node, True


def upsert_edge(
    db: Session,
    source_node_id: int,
    target_node_id: int,
    relation_type: str,
    weight: float = 1.0,
    metadata: Optional[dict[str, Any]] = None,
    created_by: str = "agent",
) -> OntologyEdge:
    if source_node_id == target_node_id:
        raise ValueError("Self-loop edges are not allowed")
    rel_key = relation_type.strip().upper().replace(" ", "_")
    ensure_relation_type(db, rel_key, is_dynamic=True, created_by=created_by)

    edge = db.scalar(
        select(OntologyEdge).where(
            OntologyEdge.source_node_id == source_node_id,
            OntologyEdge.target_node_id == target_node_id,
            OntologyEdge.relation_type == rel_key,
        )
    )
    if edge:
        edge.weight = weight
        if metadata:
            old_m = json.loads(edge.metadata_json or "{}")
            edge.metadata_json = json.dumps({**old_m, **metadata}, ensure_ascii=False)
        db.commit()
        db.refresh(edge)
        return edge

    edge = OntologyEdge(
        source_node_id=source_node_id,
        target_node_id=target_node_id,
        relation_type=rel_key,
        weight=weight,
        metadata_json=json.dumps(metadata or {}, ensure_ascii=False),
    )
    db.add(edge)
    db.commit()
    db.refresh(edge)
    return edge


def serialize_node(node: OntologyNode, project_code: str = "") -> dict[str, Any]:
    return {
        "id": node.id,
        "project_id": node.project_id,
        "project_code": project_code,
        "entity_type": node.entity_type,
        "canonical_key": node.canonical_key,
        "title": node.title,
        "summary": node.summary,
        "status": node.status,
        "confidence": node.confidence,
        "version": node.version,
        "attributes": json.loads(node.attributes_json or "{}"),
        "source_refs": json.loads(node.source_refs_json or "[]"),
        "updated_at": node.updated_at.isoformat() if node.updated_at else None,
    }


def serialize_edge(edge: OntologyEdge) -> dict[str, Any]:
    return {
        "id": edge.id,
        "source_node_id": edge.source_node_id,
        "target_node_id": edge.target_node_id,
        "relation_type": edge.relation_type,
        "weight": edge.weight,
        "metadata": json.loads(edge.metadata_json or "{}"),
    }


def get_graph(db: Session, project_id: Optional[int] = None) -> dict[str, Any]:
    projects_map = {p.id: p.code for p in db.scalars(select(Project)).all()}
    if project_id is not None:
        nodes = db.scalars(select(OntologyNode).where(OntologyNode.project_id == project_id)).all()
        node_ids = {n.id for n in nodes}
        # Also include directly connected cross-project nodes so dependencies are visible
        cross_edges = db.scalars(
            select(OntologyEdge).where(
                (OntologyEdge.source_node_id.in_(node_ids)) | (OntologyEdge.target_node_id.in_(node_ids))
            )
        ).all() if node_ids else []
        extra_ids = {
            e.source_node_id for e in cross_edges if e.source_node_id not in node_ids
        } | {
            e.target_node_id for e in cross_edges if e.target_node_id not in node_ids
        }
        if extra_ids:
            extra_nodes = db.scalars(select(OntologyNode).where(OntologyNode.id.in_(extra_ids))).all()
            nodes = list(nodes) + list(extra_nodes)
        edges = cross_edges
    else:
        nodes = db.scalars(select(OntologyNode)).all()
        edges = db.scalars(select(OntologyEdge)).all()

    entity_types = db.scalars(select(OntologyEntityType).order_by(OntologyEntityType.id)).all()
    relation_types = db.scalars(select(OntologyRelationType).order_by(OntologyRelationType.id)).all()

    return {
        "nodes": [serialize_node(n, projects_map.get(n.project_id, "")) for n in nodes],
        "edges": [serialize_edge(e) for e in edges],
        "entity_types": [
            {
                "id": et.id,
                "key": et.key,
                "label": et.label,
                "description": et.description,
                "color": et.color,
                "is_dynamic": et.is_dynamic,
                "created_by": et.created_by,
            }
            for et in entity_types
        ],
        "relation_types": [
            {
                "id": rt.id,
                "key": rt.key,
                "label": rt.label,
                "is_dynamic": rt.is_dynamic,
                "created_by": rt.created_by,
            }
            for rt in relation_types
        ],
    }


def get_node_history(db: Session, node_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(OntologyNodeVersion)
        .where(OntologyNodeVersion.node_id == node_id)
        .order_by(OntologyNodeVersion.version.desc())
    ).all()
    return [
        {
            "id": r.id,
            "version": r.version,
            "title": r.title,
            "summary": r.summary,
            "status": r.status,
            "confidence": r.confidence,
            "attributes": json.loads(r.attributes_json or "{}"),
            "source_refs": json.loads(r.source_refs_json or "[]"),
            "change_reason": r.change_reason,
            "changed_by": r.changed_by,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


def find_impacted_nodes(
    db: Session,
    source_node_id: int,
    max_hops: int = 3,
) -> list[dict[str, Any]]:
    """
    Traverse dependency/impact graph from a changed node:
    - If X DEPENDS_ON source -> X is impacted (incoming DEPENDS_ON / IMPLEMENTS / DOCUMENTS)
    - If source AFFECTS / BLOCKS Y -> Y is impacted (outgoing AFFECTS / BLOCKS)
    """
    edges = db.scalars(select(OntologyEdge)).all()
    nodes_map = {n.id: n for n in db.scalars(select(OntologyNode)).all()}
    projects_map = {p.id: p.code for p in db.scalars(select(Project)).all()}

    adj: dict[int, list[tuple[int, str]]] = {}
    for e in edges:
        if e.relation_type in ("DEPENDS_ON", "IMPLEMENTS", "DOCUMENTS"):
            # target change impacts source
            adj.setdefault(e.target_node_id, []).append((e.source_node_id, e.relation_type))
        if e.relation_type in ("AFFECTS", "BLOCKS", "RAISES"):
            # source change impacts target
            adj.setdefault(e.source_node_id, []).append((e.target_node_id, e.relation_type))
        # Also propagate within same project along OWNS/PARTICIPATES_IN at reduced reach
        if e.relation_type in ("OWNS",):
            adj.setdefault(e.target_node_id, []).append((e.source_node_id, e.relation_type))

    visited: set[int] = {source_node_id}
    queue: deque[tuple[int, int, str]] = deque([(source_node_id, 0, "")])
    impacted: list[dict[str, Any]] = []

    while queue:
        curr_id, hop, via_rel = queue.popleft()
        if hop > 0 and curr_id in nodes_map:
            n = nodes_map[curr_id]
            impacted.append(
                {
                    "node_id": n.id,
                    "project_id": n.project_id,
                    "project_code": projects_map.get(n.project_id, ""),
                    "entity_type": n.entity_type,
                    "title": n.title,
                    "status": n.status,
                    "hop": hop,
                    "via_relation": via_rel,
                }
            )
        if hop >= max_hops:
            continue
        for nxt_id, rel in adj.get(curr_id, []):
            if nxt_id not in visited:
                visited.add(nxt_id)
                queue.append((nxt_id, hop + 1, rel))

    return impacted


def detect_ontology_gaps(db: Session, project_id: int) -> list[dict[str, Any]]:
    nodes = db.scalars(select(OntologyNode).where(OntologyNode.project_id == project_id)).all()
    gaps: list[dict[str, Any]] = []
    for n in nodes:
        attrs = json.loads(n.attributes_json or "{}")
        if n.entity_type == "OpenQuestion" and n.status != "resolved":
            gaps.append(
                {
                    "node_id": n.id,
                    "kind": "open_question",
                    "severity": "high",
                    "title": n.title,
                    "description": n.summary or "Открытый вопрос требует ответа стейкхолдера.",
                }
            )
        elif n.confidence < 0.78:
            gaps.append(
                {
                    "node_id": n.id,
                    "kind": "low_confidence",
                    "severity": "medium",
                    "title": f"Низкая уверенность: {n.title}",
                    "description": f"Уверенность {int(n.confidence * 100)}% — требуется подтверждение.",
                }
            )
        elif n.entity_type == "Requirement" and not attrs.get("acceptance_criteria"):
            gaps.append(
                {
                    "node_id": n.id,
                    "kind": "missing_acceptance_criteria",
                    "severity": "medium",
                    "title": f"Нет критериев приёмки: {n.title}",
                    "description": "Для требования не зафиксированы измеримые Acceptance Criteria.",
                }
            )
        elif n.entity_type == "Risk" and n.status in ("open", "active", "critical"):
            gaps.append(
                {
                    "node_id": n.id,
                    "kind": "unmitigated_risk",
                    "severity": "high",
                    "title": f"Незакрытый риск: {n.title}",
                    "description": n.summary or "Не определён план митигации или владелец риска.",
                }
            )
    return gaps
