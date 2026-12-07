from __future__ import annotations

import asyncio
import json
import os
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel, Field

from .database import db_session, init_db
from .seed import seed_initial_data


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _serialize_entity(row: Any, base_url: str = "") -> dict[str, Any]:
    tags = json.loads(row["tags_json"] or "[]")
    custom_props = json.loads(row["custom_properties_json"] or "{}")
    return {
        "id": row["id"],
        "entityType": row["entity_type"],
        "fullyQualifiedName": row["fqn"],
        "name": row["name"],
        "displayName": row["display_name"],
        "domain": {"name": row["domain_name"]},
        "description": row["description"],
        "owner": {"name": row["owner"]},
        "status": row["status"],
        "tags": [{"tagFQN": t} for t in tags],
        "customProperties": custom_props,
        "version": round(float(row["version"]), 2),
        "updatedAt": row["updated_at"],
        "href": f"{base_url}/entity/{row['id']}" if base_url else f"/entity/{row['id']}",
    }


async def _dispatch_change_event(event_type: str, payload: dict[str, Any]) -> None:
    if payload.get("origin") == "self":
        return
    with db_session() as conn:
        subs = conn.execute("SELECT endpoint_url, event_types_json FROM event_subscriptions WHERE active = 1").fetchall()
    if not subs:
        return
    async with httpx.AsyncClient(timeout=4.0) as client:
        for s in subs:
            ev_types = json.loads(s["event_types_json"] or "[]")
            if ev_types and event_type not in ev_types:
                continue
            try:
                await client.post(s["endpoint_url"], json={"eventType": event_type, **payload})
            except Exception:
                pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    seed_initial_data()
    yield


app = FastAPI(
    title="Local Test OpenMetadata Sandbox",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class DomainCreate(BaseModel):
    name: str
    displayName: str
    description: str = ""
    owner: str = "Аналитик"


class EntityUpsertRequest(BaseModel):
    fullyQualifiedName: str
    name: Optional[str] = None
    displayName: str
    domain: str = "PAY-2026"
    description: str = ""
    owner: str = "Аналитик"
    status: str = "active"
    tags: list[str] = Field(default_factory=list)
    customProperties: dict[str, Any] = Field(default_factory=dict)
    changeDescription: str = "Updated via API"
    updatedBy: str = "analyst"


class LineageUpsertRequest(BaseModel):
    fromEntityId: int
    toEntityId: int
    description: str = ""


class ClassificationCreate(BaseModel):
    name: str
    description: str = ""
    tags: list[str] = Field(default_factory=list)


class TagCreate(BaseModel):
    name: str


class SubscriptionCreate(BaseModel):
    name: str
    endpoint: str
    eventTypes: list[str] = Field(default_factory=lambda: ["entityCreated", "entityUpdated", "lineageUpdated"])


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "openmetadata-sandbox"}


@app.get("/api/v1/domains")
def list_domains() -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM domains ORDER BY id ASC").fetchall()
    return {
        "data": [
            {
                "id": r["id"],
                "name": r["name"],
                "displayName": r["display_name"],
                "description": r["description"],
                "owner": {"name": r["owner"]},
                "version": r["version"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]
    }


@app.post("/api/v1/domains")
def create_domain(payload: DomainCreate) -> dict[str, Any]:
    now = _now()
    name = payload.name.upper()
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM domains WHERE name = ?", (name,)).fetchone()
        if existing:
            conn.execute(
                "UPDATE domains SET display_name = ?, description = ?, owner = ?, version = round(version + 0.1, 2), updated_at = ? WHERE name = ?",
                (payload.displayName, payload.description, payload.owner, now, name),
            )
        else:
            conn.execute(
                "INSERT INTO domains (name, display_name, description, owner, version, updated_at) VALUES (?, ?, ?, ?, 0.1, ?)",
                (name, payload.displayName, payload.description, payload.owner, now),
            )
        row = conn.execute("SELECT * FROM domains WHERE name = ?", (name,)).fetchone()
    return {
        "id": row["id"],
        "name": row["name"],
        "displayName": row["display_name"],
        "description": row["description"],
    }


async def _upsert_entity_impl(
    entity_type: str,
    payload: EntityUpsertRequest,
    request: Request,
    x_analyst_hub_origin: Optional[str],
    force_id: Optional[int] = None,
) -> dict[str, Any]:
    now = _now()
    origin = "self" if x_analyst_hub_origin == "self" else "human"
    name = payload.name or payload.fullyQualifiedName.split(".")[-1]
    domain_name = payload.domain.upper()

    with db_session() as conn:
        # Ensure domain exists
        dom = conn.execute("SELECT id FROM domains WHERE name = ?", (domain_name,)).fetchone()
        if not dom:
            conn.execute(
                "INSERT INTO domains (name, display_name, description, owner, version, updated_at) VALUES (?, ?, '', ?, 0.1, ?)",
                (domain_name, domain_name, payload.owner, now),
            )

        # Ensure any classification tags exist
        for tag_fqn in payload.tags:
            if "." in tag_fqn:
                cls_name, tag_name = tag_fqn.split(".", 1)
                cls_row = conn.execute("SELECT id, tags_json FROM classifications WHERE name = ?", (cls_name,)).fetchone()
                if not cls_row:
                    conn.execute(
                        "INSERT INTO classifications (name, description, tags_json, is_dynamic, created_at) VALUES (?, ?, ?, 1, ?)",
                        (cls_name, f"Dynamic classification {cls_name}", json.dumps([tag_name], ensure_ascii=False), now),
                    )
                else:
                    tags_list = json.loads(cls_row["tags_json"] or "[]")
                    if tag_name not in tags_list:
                        tags_list.append(tag_name)
                        conn.execute(
                            "UPDATE classifications SET tags_json = ? WHERE id = ?",
                            (json.dumps(tags_list, ensure_ascii=False), cls_row["id"]),
                        )

        existing = (
            conn.execute("SELECT * FROM entities WHERE id = ?", (force_id,)).fetchone()
            if force_id is not None
            else conn.execute("SELECT * FROM entities WHERE fqn = ?", (payload.fullyQualifiedName,)).fetchone()
        )

        if existing is None:
            cur = conn.execute(
                """
                INSERT INTO entities (entity_type, fqn, name, display_name, domain_name, description, owner, status, tags_json, custom_properties_json, version, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.1, ?)
                """,
                (
                    entity_type,
                    payload.fullyQualifiedName,
                    name,
                    payload.displayName,
                    domain_name,
                    payload.description,
                    payload.owner,
                    payload.status,
                    json.dumps(payload.tags, ensure_ascii=False),
                    json.dumps(payload.customProperties, ensure_ascii=False),
                    now,
                ),
            )
            eid = cur.lastrowid
            conn.execute(
                """
                INSERT INTO entity_versions (entity_id, version, display_name, description, status, tags_json, custom_properties_json, change_description, updated_by, origin, created_at)
                VALUES (?, 0.1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    eid,
                    payload.displayName,
                    payload.description,
                    payload.status,
                    json.dumps(payload.tags, ensure_ascii=False),
                    json.dumps(payload.customProperties, ensure_ascii=False),
                    payload.changeDescription,
                    payload.updatedBy,
                    origin,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM entities WHERE id = ?", (eid,)).fetchone()
            ev_type = "entityCreated"
            prev_desc = ""
        else:
            eid = existing["id"]
            prev_desc = existing["description"]
            old_tags = json.loads(existing["tags_json"] or "[]")
            merged_tags = list(dict.fromkeys(old_tags + payload.tags)) if payload.tags else old_tags
            old_props = json.loads(existing["custom_properties_json"] or "{}")
            merged_props = {**old_props, **payload.customProperties}
            new_ver = round(float(existing["version"]) + 0.1, 2)

            conn.execute(
                """
                UPDATE entities
                SET display_name = ?, domain_name = ?, description = ?, owner = ?, status = ?,
                    tags_json = ?, custom_properties_json = ?, version = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    payload.displayName,
                    domain_name,
                    payload.description or prev_desc,
                    payload.owner or existing["owner"],
                    payload.status or existing["status"],
                    json.dumps(merged_tags, ensure_ascii=False),
                    json.dumps(merged_props, ensure_ascii=False),
                    new_ver,
                    now,
                    eid,
                ),
            )
            conn.execute(
                """
                INSERT INTO entity_versions (entity_id, version, display_name, description, status, tags_json, custom_properties_json, change_description, updated_by, origin, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    eid,
                    new_ver,
                    payload.displayName,
                    payload.description or prev_desc,
                    payload.status or existing["status"],
                    json.dumps(merged_tags, ensure_ascii=False),
                    json.dumps(merged_props, ensure_ascii=False),
                    payload.changeDescription,
                    payload.updatedBy,
                    origin,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM entities WHERE id = ?", (eid,)).fetchone()
            ev_type = "entityUpdated"

    base_url = str(request.base_url).rstrip("/")
    serialized = _serialize_entity(row, base_url)
    asyncio.create_task(
        _dispatch_change_event(
            ev_type,
            {
                "entityType": entity_type,
                "entityId": row["id"],
                "fqn": row["fqn"],
                "domain": row["domain_name"],
                "displayName": row["display_name"],
                "version": row["version"],
                "previousDescription": prev_desc,
                "description": row["description"],
                "customProperties": json.loads(row["custom_properties_json"] or "{}"),
                "changeDescription": payload.changeDescription,
                "updatedBy": payload.updatedBy,
                "origin": origin,
            },
        )
    )
    return serialized


@app.get("/api/v1/apiEndpoints")
def list_api_endpoints(request: Request, domain: Optional[str] = Query(default=None)) -> dict[str, Any]:
    sql = "SELECT * FROM entities WHERE entity_type = 'apiEndpoint'"
    params: list[Any] = []
    if domain:
        sql += " AND domain_name = ?"
        params.append(domain.upper())
    sql += " ORDER BY id ASC"
    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()
    base_url = str(request.base_url).rstrip("/")
    return {"data": [_serialize_entity(r, base_url) for r in rows]}


@app.put("/api/v1/apiEndpoints")
@app.post("/api/v1/apiEndpoints")
async def upsert_api_endpoint(
    payload: EntityUpsertRequest,
    request: Request,
    x_analyst_hub_origin: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    return await _upsert_entity_impl("apiEndpoint", payload, request, x_analyst_hub_origin)


@app.put("/api/v1/apiEndpoints/{entity_id}")
async def update_api_endpoint_by_id(
    entity_id: int,
    payload: EntityUpsertRequest,
    request: Request,
    x_analyst_hub_origin: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    return await _upsert_entity_impl("apiEndpoint", payload, request, x_analyst_hub_origin, force_id=entity_id)


@app.get("/api/v1/glossaryTerms")
def list_glossary_terms(request: Request, domain: Optional[str] = Query(default=None)) -> dict[str, Any]:
    sql = "SELECT * FROM entities WHERE entity_type = 'glossaryTerm'"
    params: list[Any] = []
    if domain:
        sql += " AND domain_name = ?"
        params.append(domain.upper())
    sql += " ORDER BY id ASC"
    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()
    base_url = str(request.base_url).rstrip("/")
    return {"data": [_serialize_entity(r, base_url) for r in rows]}


@app.put("/api/v1/glossaryTerms")
@app.post("/api/v1/glossaryTerms")
async def upsert_glossary_term(
    payload: EntityUpsertRequest,
    request: Request,
    x_analyst_hub_origin: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    return await _upsert_entity_impl("glossaryTerm", payload, request, x_analyst_hub_origin)


@app.put("/api/v1/glossaryTerms/{entity_id}")
async def update_glossary_term_by_id(
    entity_id: int,
    payload: EntityUpsertRequest,
    request: Request,
    x_analyst_hub_origin: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    return await _upsert_entity_impl("glossaryTerm", payload, request, x_analyst_hub_origin, force_id=entity_id)


@app.get("/api/v1/entities/{entity_id}")
def get_entity(entity_id: int, request: Request) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM entities WHERE id = ?", (entity_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Entity not found")
    base_url = str(request.base_url).rstrip("/")
    return _serialize_entity(row, base_url)


@app.get("/api/v1/entities/{entity_id}/versions")
def get_entity_versions(entity_id: int) -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM entity_versions WHERE entity_id = ? ORDER BY version DESC, id DESC",
            (entity_id,),
        ).fetchall()
    return {
        "versions": [
            {
                "id": r["id"],
                "version": round(float(r["version"]), 2),
                "displayName": r["display_name"],
                "description": r["description"],
                "status": r["status"],
                "tags": json.loads(r["tags_json"] or "[]"),
                "customProperties": json.loads(r["custom_properties_json"] or "{}"),
                "changeDescription": r["change_description"],
                "updatedBy": r["updated_by"],
                "origin": r["origin"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]
    }


@app.get("/api/v1/classifications")
def list_classifications() -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM classifications ORDER BY id ASC").fetchall()
    return {
        "data": [
            {
                "id": r["id"],
                "name": r["name"],
                "description": r["description"],
                "tags": json.loads(r["tags_json"] or "[]"),
                "isDynamic": bool(r["is_dynamic"]),
            }
            for r in rows
        ]
    }


@app.post("/api/v1/classifications")
def create_classification(payload: ClassificationCreate) -> dict[str, Any]:
    now = _now()
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM classifications WHERE name = ?", (payload.name,)).fetchone()
        if existing:
            return {"name": payload.name, "status": "exists"}
        conn.execute(
            "INSERT INTO classifications (name, description, tags_json, is_dynamic, created_at) VALUES (?, ?, ?, 1, ?)",
            (payload.name, payload.description, json.dumps(payload.tags, ensure_ascii=False), now),
        )
    return {"name": payload.name, "tags": payload.tags, "isDynamic": True}


@app.post("/api/v1/classifications/{classification_name}/tags")
def add_tag(classification_name: str, payload: TagCreate) -> dict[str, Any]:
    now = _now()
    with db_session() as conn:
        row = conn.execute("SELECT id, tags_json FROM classifications WHERE name = ?", (classification_name,)).fetchone()
        if not row:
            conn.execute(
                "INSERT INTO classifications (name, description, tags_json, is_dynamic, created_at) VALUES (?, ?, ?, 1, ?)",
                (classification_name, f"Динамическая классификация {classification_name}", json.dumps([payload.name], ensure_ascii=False), now),
            )
            tags = [payload.name]
        else:
            tags = json.loads(row["tags_json"] or "[]")
            if payload.name not in tags:
                tags.append(payload.name)
                conn.execute(
                    "UPDATE classifications SET tags_json = ? WHERE id = ?",
                    (json.dumps(tags, ensure_ascii=False), row["id"]),
                )
    return {"classification": classification_name, "tagFQN": f"{classification_name}.{payload.name}", "tags": tags}


@app.get("/api/v1/lineage")
def get_all_lineage(domain: Optional[str] = Query(default=None)) -> dict[str, Any]:
    with db_session() as conn:
        edges = conn.execute("SELECT * FROM lineage_edges ORDER BY id ASC").fetchall()
        entities = {r["id"]: r for r in conn.execute("SELECT * FROM entities").fetchall()}
    filtered = []
    for e in edges:
        f_ent = entities.get(e["from_entity_id"])
        t_ent = entities.get(e["to_entity_id"])
        if not f_ent or not t_ent:
            continue
        if domain and f_ent["domain_name"] != domain.upper() and t_ent["domain_name"] != domain.upper():
            continue
        filtered.append(
            {
                "id": e["id"],
                "fromEntity": {"id": f_ent["id"], "fqn": f_ent["fqn"], "domain": f_ent["domain_name"]},
                "toEntity": {"id": t_ent["id"], "fqn": t_ent["fqn"], "domain": t_ent["domain_name"]},
                "description": e["description"],
            }
        )
    return {"edges": filtered}


@app.put("/api/v1/lineage")
def upsert_lineage(payload: LineageUpsertRequest) -> dict[str, Any]:
    if payload.fromEntityId == payload.toEntityId:
        raise HTTPException(status_code=400, detail="Self-loop lineage is not allowed")
    now = _now()
    with db_session() as conn:
        existing = conn.execute(
            "SELECT id FROM lineage_edges WHERE from_entity_id = ? AND to_entity_id = ?",
            (payload.fromEntityId, payload.toEntityId),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE lineage_edges SET description = ? WHERE id = ?",
                (payload.description, existing["id"]),
            )
            eid = existing["id"]
        else:
            cur = conn.execute(
                "INSERT INTO lineage_edges (from_entity_id, to_entity_id, description, created_at) VALUES (?, ?, ?, ?)",
                (payload.fromEntityId, payload.toEntityId, payload.description, now),
            )
            eid = cur.lastrowid
    return {"id": eid, "fromEntityId": payload.fromEntityId, "toEntityId": payload.toEntityId, "description": payload.description}


@app.get("/api/v1/lineage/{entity_id}")
def get_entity_lineage_impact(
    entity_id: int,
    downstreamDepth: int = Query(default=3, ge=1, le=5),
) -> dict[str, Any]:
    with db_session() as conn:
        root = conn.execute("SELECT * FROM entities WHERE id = ?", (entity_id,)).fetchone()
        if not root:
            raise HTTPException(status_code=404, detail="Entity not found")
        edges = conn.execute("SELECT * FROM lineage_edges").fetchall()
        entities = {r["id"]: r for r in conn.execute("SELECT * FROM entities").fetchall()}

    adj: dict[int, list[tuple[int, str]]] = {}
    for e in edges:
        adj.setdefault(e["from_entity_id"], []).append((e["to_entity_id"], e["description"]))

    visited: set[int] = {entity_id}
    queue: deque[tuple[int, int, str]] = deque([(entity_id, 0, "")])
    downstream: list[dict[str, Any]] = []

    while queue:
        curr, hop, desc = queue.popleft()
        if hop > 0 and curr in entities:
            ent = entities[curr]
            downstream.append(
                {
                    "node_id": ent["id"],
                    "fqn": ent["fqn"],
                    "project_code": ent["domain_name"],
                    "entity_type": ent["entity_type"],
                    "title": ent["display_name"],
                    "status": ent["status"],
                    "hop": hop,
                    "via_relation": f"LINEAGE ({desc})" if desc else "LINEAGE",
                }
            )
        if hop >= downstreamDepth:
            continue
        for nxt, d in adj.get(curr, []):
            if nxt not in visited:
                visited.add(nxt)
                queue.append((nxt, hop + 1, d))

    return {"entity": _serialize_entity(root), "downstream": downstream}


@app.get("/api/v1/search/query")
def search_entities(request: Request, q: str = Query(default=""), domain: Optional[str] = Query(default=None)) -> dict[str, Any]:
    term = f"%{q.strip()}%"
    sql = "SELECT * FROM entities WHERE (fqn LIKE ? OR display_name LIKE ? OR description LIKE ? OR tags_json LIKE ?)"
    params: list[Any] = [term, term, term, term]
    if domain:
        sql += " AND domain_name = ?"
        params.append(domain.upper())
    sql += " ORDER BY id ASC LIMIT 30"
    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()
    base_url = str(request.base_url).rstrip("/")
    return {"data": [_serialize_entity(r, base_url) for r in rows]}


@app.get("/api/v1/events/subscriptions")
def list_subscriptions() -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM event_subscriptions ORDER BY id ASC").fetchall()
    return {
        "data": [
            {
                "id": r["id"],
                "name": r["name"],
                "endpoint": r["endpoint_url"],
                "eventTypes": json.loads(r["event_types_json"] or "[]"),
                "active": bool(r["active"]),
            }
            for r in rows
        ]
    }


@app.post("/api/v1/events/subscriptions")
def register_subscription(payload: SubscriptionCreate) -> dict[str, Any]:
    now = _now()
    ev_json = json.dumps(payload.eventTypes)
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM event_subscriptions WHERE name = ?", (payload.name,)).fetchone()
        if existing:
            conn.execute(
                "UPDATE event_subscriptions SET endpoint_url = ?, event_types_json = ?, active = 1 WHERE id = ?",
                (payload.endpoint, ev_json, existing["id"]),
            )
            sid = existing["id"]
        else:
            cur = conn.execute(
                "INSERT INTO event_subscriptions (name, endpoint_url, event_types_json, active, created_at) VALUES (?, ?, ?, 1, ?)",
                (payload.name, payload.endpoint, ev_json, now),
            )
            sid = cur.lastrowid
    return {"id": sid, "name": payload.name, "endpoint": payload.endpoint, "active": True}


@app.get("/", response_class=HTMLResponse)
def ui_home() -> RedirectResponse:
    with db_session() as conn:
        row = conn.execute("SELECT id FROM entities ORDER BY id ASC LIMIT 1").fetchone()
    if row:
        return RedirectResponse(url=f"/entity/{row['id']}")
    return RedirectResponse(url="/ui")


@app.get("/entity/{entity_id}", response_class=HTMLResponse)
@app.get("/ui", response_class=HTMLResponse)
def openmetadata_web_ui(entity_id: Optional[int] = None) -> HTMLResponse:
    html = """<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <title>OpenMetadata Sandbox — Analytic HUB</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; }
    header { height: 56px; background: #1e1b4b; color: #fff; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; }
    header h1 { font-size: 16px; margin: 0; display: flex; align-items: center; gap: 10px; }
    .badge { background: #4f46e5; padding: 2px 8px; border-radius: 999px; font-size: 11px; }
    .layout { display: grid; grid-template-columns: 320px 1fr; min-height: calc(100vh - 56px); }
    aside { background: #fff; border-right: 1px solid #e2e8f0; padding: 16px; overflow-y: auto; }
    main { padding: 24px 36px; max-width: 980px; }
    .group { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #64748b; margin: 14px 0 6px; }
    .nav-item { display: block; padding: 8px 10px; border-radius: 6px; text-decoration: none; color: #1e293b; font-size: 13px; margin-bottom: 2px; }
    .nav-item:hover { background: #f1f5f9; }
    .nav-item.active { background: #eef2ff; color: #4338ca; font-weight: 600; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 22px; box-shadow: 0 1px 2px rgba(15,23,42,.05); }
    .tag { display: inline-block; background: #e0e7ff; color: #3730a3; padding: 2px 8px; border-radius: 999px; font-size: 11px; margin-right: 6px; }
    .btn { border: none; border-radius: 6px; padding: 8px 14px; font-size: 13px; cursor: pointer; background: #e2e8f0; color: #0f172a; }
    .btn-primary { background: #4f46e5; color: #fff; }
    .meta { font-size: 12px; color: #64748b; }
    .editor { display: none; margin-top: 16px; padding-top: 16px; border-top: 1px solid #e2e8f0; }
    .editor input, .editor textarea { width: 100%; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px; margin-bottom: 10px; font-family: inherit; }
    .editor textarea { min-height: 100px; font-size: 13px; }
    .lineage-pill { display: inline-block; background: #fef3c7; color: #92400e; padding: 4px 10px; border-radius: 6px; font-size: 12px; margin: 4px 6px 4px 0; }
    .toast { position: fixed; bottom: 18px; right: 18px; background: #047857; color: #fff; padding: 10px 16px; border-radius: 8px; display: none; font-size: 13px; }
  </style>
</head>
<body>
  <header>
    <h1>OpenMetadata Sandbox <span class="badge">REST /api/v1 · :8585</span></h1>
    <div style="display:flex;gap:10px;">
      <a class="btn" href="__CONFLUENCE_UI_URL__" style="text-decoration:none;">Confluence :8090</a>
      <a class="btn btn-primary" href="__ANALYTIC_HUB_UI_URL__" style="text-decoration:none;">Открыть Analytic HUB</a>
    </div>
  </header>
  <div class="layout">
    <aside id="sidebar">Загрузка каталога...</aside>
    <main>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
          <div>
            <div class="meta" id="ent-fqn">...</div>
            <h2 id="ent-title" style="margin:4px 0 8px;">...</h2>
            <div id="ent-tags"></div>
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-primary" onclick="toggleEdit()">Редактировать</button>
            <button class="btn" onclick="loadVersions()">Версии</button>
          </div>
        </div>
        <p id="ent-desc" style="line-height:1.6;"></p>
        <div class="meta" id="ent-meta"></div>

        <div style="margin-top:16px;">
          <strong>Custom Properties:</strong>
          <pre id="ent-props" style="background:#f1f5f9;padding:12px;border-radius:8px;font-size:12px;overflow:auto;"></pre>
        </div>

        <div style="margin-top:16px;">
          <strong>Downstream Lineage (зависимые сущности):</strong>
          <div id="ent-lineage" style="margin-top:6px;"></div>
        </div>

        <div class="editor" id="editor">
          <h3 style="margin-top:0;">Редактирование сущности (отправит ChangeEvent в Watchdog!)</h3>
          <input id="edit-name" placeholder="Display Name" />
          <textarea id="edit-desc" placeholder="Description"></textarea>
          <input id="edit-status" placeholder="Status (active / approved / open / breaking_change)" />
          <textarea id="edit-props" placeholder="Custom Properties JSON" style="font-family:monospace;"></textarea>
          <input id="edit-msg" placeholder="Change description (например: Deprecation payments:card_token_v1)" />
          <button class="btn btn-primary" onclick="saveEdit()">Сохранить в OpenMetadata</button>
        </div>

        <div id="versions" style="margin-top:18px;font-size:12px;"></div>
      </div>
    </main>
  </div>
  <div class="toast" id="toast"></div>
  <script>
    let current = null;
    const initId = __ENTITY_ID__;

    function toast(m) {
      const el = document.getElementById('toast');
      el.textContent = m;
      el.style.display = 'block';
      setTimeout(() => el.style.display = 'none', 3200);
    }

    async function loadSidebar(activeId) {
      const [apis, terms] = await Promise.all([
        fetch('/api/v1/apiEndpoints').then(r => r.json()),
        fetch('/api/v1/glossaryTerms').then(r => r.json())
      ]);
      const all = [...apis.data, ...terms.data];
      const byDomain = {};
      for (const e of all) {
        const d = e.domain.name;
        byDomain[d] = byDomain[d] || [];
        byDomain[d].push(e);
      }
      let html = '';
      for (const [dom, items] of Object.entries(byDomain)) {
        html += `<div class="group">Domain · ${dom}</div>`;
        for (const e of items) {
          const cls = e.id === activeId ? 'nav-item active' : 'nav-item';
          html += `<a class="${cls}" href="/entity/${e.id}" onclick="event.preventDefault(); selectEntity(${e.id})"><div>${e.displayName}</div><div class="meta">${e.entityType} · v${e.version}</div></a>`;
        }
      }
      document.getElementById('sidebar').innerHTML = html;
      return all;
    }

    async function selectEntity(id) {
      const [ent, lin] = await Promise.all([
        fetch(`/api/v1/entities/${id}`).then(r => r.json()),
        fetch(`/api/v1/lineage/${id}`).then(r => r.json())
      ]);
      current = ent;
      history.replaceState(null, '', `/entity/${ent.id}`);
      document.getElementById('ent-fqn').textContent = `${ent.entityType} · ${ent.fullyQualifiedName} · v${ent.version}`;
      document.getElementById('ent-title').textContent = ent.displayName;
      document.getElementById('ent-desc').textContent = ent.description;
      document.getElementById('ent-meta').textContent = `Domain: ${ent.domain.name} · Owner: ${ent.owner.name} · Status: ${ent.status}`;
      document.getElementById('ent-tags').innerHTML = (ent.tags || []).map(t => `<span class="tag">${t.tagFQN}</span>`).join('');
      document.getElementById('ent-props').textContent = JSON.stringify(ent.customProperties || {}, null, 2);
      document.getElementById('ent-lineage').innerHTML = (lin.downstream || []).length
        ? lin.downstream.map(d => `<span class="lineage-pill">[${d.project_code}] ${d.fqn} (hop ${d.hop})</span>`).join('')
        : '<span class="meta">Нет downstream зависимостей</span>';

      document.getElementById('edit-name').value = ent.displayName;
      document.getElementById('edit-desc').value = ent.description;
      document.getElementById('edit-status').value = ent.status;
      document.getElementById('edit-props').value = JSON.stringify(ent.customProperties || {}, null, 2);
      document.getElementById('edit-msg').value = '';
      document.getElementById('editor').style.display = 'none';
      document.getElementById('versions').innerHTML = '';
      await loadSidebar(ent.id);
    }

    function toggleEdit() {
      const el = document.getElementById('editor');
      el.style.display = el.style.display === 'block' ? 'none' : 'block';
    }

    async function saveEdit() {
      if (!current) return;
      const endpoint = current.entityType === 'apiEndpoint' ? `/api/v1/apiEndpoints/${current.id}` : `/api/v1/glossaryTerms/${current.id}`;
      let props = {};
      try { props = JSON.parse(document.getElementById('edit-props').value || '{}'); } catch {}
      const res = await fetch(endpoint, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          fullyQualifiedName: current.fullyQualifiedName,
          displayName: document.getElementById('edit-name').value,
          domain: current.domain.name,
          description: document.getElementById('edit-desc').value,
          owner: current.owner.name,
          status: document.getElementById('edit-status').value,
          customProperties: props,
          changeDescription: document.getElementById('edit-msg').value || 'Manual edit in OpenMetadata UI',
          updatedBy: 'OpenMetadata User'
        })
      });
      if (res.ok) {
        const upd = await res.json();
        toast('Сохранено v' + upd.version + ' — ChangeEvent отправлен!');
        await selectEntity(upd.id);
      }
    }

    async function loadVersions() {
      if (!current) return;
      const res = await fetch(`/api/v1/entities/${current.id}/versions`).then(r => r.json());
      document.getElementById('versions').innerHTML = '<h4>История версий</h4>' + res.versions.map(v =>
        `<div style="padding:6px 0;border-bottom:1px solid #e2e8f0;"><strong>v${v.version}</strong> (${v.origin}) — ${v.changeDescription} · <em>${v.updatedBy}</em></div>`
      ).join('');
    }

    (async function() {
      if (initId) await selectEntity(initId);
      else {
        const all = await loadSidebar(null);
        if (all.length) await selectEntity(all[0].id);
      }
    })();
  </script>
</body>
</html>
"""
    html = html.replace("__ENTITY_ID__", str(entity_id) if entity_id else "null")
    html = html.replace("__CONFLUENCE_UI_URL__", os.environ.get("CONFLUENCE_UI_URL", "http://127.0.0.1:8090"))
    html = html.replace("__ANALYTIC_HUB_UI_URL__", os.environ.get("ANALYTIC_HUB_UI_URL", "http://localhost:3000"))
    return HTMLResponse(content=html)
