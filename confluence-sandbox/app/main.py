from __future__ import annotations

import asyncio
import json
import os
import re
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


def _serialize_page(row: Any, base_url: str = "") -> dict[str, Any]:
    labels = json.loads(row["labels_json"] or "[]")
    page_id = row["id"]
    space_key = row["space_key"]
    return {
        "id": str(page_id),
        "type": "page",
        "status": "current",
        "title": row["title"],
        "space": {"key": space_key},
        "version": {"number": row["version"], "by": {"displayName": row["author"]}, "when": row["updated_at"]},
        "body": {
            "storage": {
                "value": row["body_html"],
                "representation": "storage",
            }
        },
        "metadata": {
            "labels": {
                "results": [{"name": lbl} for lbl in labels]
            }
        },
        "ancestors": [{"id": str(row["parent_id"])}] if row["parent_id"] else [],
        "_links": {
            "webui": f"/wiki/spaces/{space_key}/pages/{page_id}",
            "self": f"{base_url}/wiki/rest/api/content/{page_id}",
        },
    }


async def _dispatch_webhooks(event_name: str, payload: dict[str, Any]) -> None:
    if payload.get("origin") == "self":
        return
    with db_session() as conn:
        rows = conn.execute("SELECT url, events_json FROM webhooks WHERE active = 1").fetchall()
    if not rows:
        return
    async with httpx.AsyncClient(timeout=4.0) as client:
        for r in rows:
            events = json.loads(r["events_json"] or "[]")
            if events and event_name not in events:
                continue
            try:
                await client.post(r["url"], json={"event": event_name, **payload})
            except Exception:
                # Best-effort webhook delivery in local sandbox
                pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    seed_initial_data()
    yield


app = FastAPI(
    title="Local Test Confluence Sandbox",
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


class SpaceCreate(BaseModel):
    key: str = Field(..., min_length=2, max_length=24)
    name: str
    description: str = ""


class ContentCreate(BaseModel):
    type: str = "page"
    title: str
    space: dict[str, str]
    body: dict[str, Any]
    ancestors: list[dict[str, Any]] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)
    author: str = "Analyst"


class ContentUpdate(BaseModel):
    type: str = "page"
    title: str
    body: dict[str, Any]
    version: dict[str, Any] = Field(default_factory=lambda: {"number": 1, "message": ""})
    metadata: Optional[dict[str, Any]] = None
    author: str = "Analyst"


class WebhookCreate(BaseModel):
    url: str
    events: list[str] = Field(default_factory=lambda: ["page_created", "page_updated"])


class CommentCreate(BaseModel):
    author: str = "Reviewer"
    body: str


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "confluence-sandbox"}


@app.get("/wiki/rest/api/space")
def list_spaces() -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute("SELECT key, name, description, created_at FROM spaces ORDER BY key").fetchall()
    return {
        "results": [
            {
                "key": r["key"],
                "name": r["name"],
                "description": {"plain": {"value": r["description"]}},
                "createdAt": r["created_at"],
            }
            for r in rows
        ]
    }


@app.post("/wiki/rest/api/space")
def create_space(payload: SpaceCreate) -> dict[str, Any]:
    key = payload.key.upper()
    now = _now()
    with db_session() as conn:
        existing = conn.execute("SELECT key FROM spaces WHERE key = ?", (key,)).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail=f"Space {key} already exists")
        conn.execute(
            "INSERT INTO spaces (key, name, description, created_at) VALUES (?, ?, ?, ?)",
            (key, payload.name, payload.description, now),
        )
    return {"key": key, "name": payload.name, "description": payload.description}


@app.get("/wiki/rest/api/content")
def list_content(
    request: Request,
    spaceKey: Optional[str] = Query(default=None),
    title: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    sql = "SELECT * FROM pages WHERE 1=1"
    params: list[Any] = []
    if spaceKey:
        sql += " AND space_key = ?"
        params.append(spaceKey.upper())
    if title:
        sql += " AND title = ?"
        params.append(title)
    sql += " ORDER BY id ASC LIMIT ?"
    params.append(limit)
    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()
    base_url = str(request.base_url).rstrip("/")
    return {"results": [_serialize_page(r, base_url) for r in rows], "size": len(rows)}


@app.post("/wiki/rest/api/content")
async def create_content(
    payload: ContentCreate,
    request: Request,
    x_analyst_hub_origin: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    space_key = (payload.space or {}).get("key", "").upper()
    if not space_key:
        raise HTTPException(status_code=400, detail="space.key is required")

    storage = (payload.body or {}).get("storage", {})
    body_html = storage.get("value", "")
    labels_raw = (payload.metadata or {}).get("labels", {}).get("results", [])
    if isinstance(labels_raw, list):
        labels = [item["name"] if isinstance(item, dict) else str(item) for item in labels_raw]
    else:
        labels = []
    parent_id = None
    if payload.ancestors:
        try:
            parent_id = int(payload.ancestors[0]["id"])
        except Exception:
            parent_id = None

    origin = "self" if x_analyst_hub_origin == "self" else "human"
    now = _now()

    with db_session() as conn:
        sp = conn.execute("SELECT key FROM spaces WHERE key = ?", (space_key,)).fetchone()
        if not sp:
            conn.execute(
                "INSERT INTO spaces (key, name, description, created_at) VALUES (?, ?, ?, ?)",
                (space_key, f"Space {space_key}", "Auto-created space", now),
            )
        cur = conn.execute(
            """
            INSERT INTO pages (space_key, parent_id, title, body_html, labels_json, version, author, updated_at, created_at)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
            """,
            (space_key, parent_id, payload.title, body_html, json.dumps(labels, ensure_ascii=False), payload.author, now, now),
        )
        page_id = cur.lastrowid
        conn.execute(
            """
            INSERT INTO page_versions (page_id, version, title, body_html, version_message, author, origin, created_at)
            VALUES (?, 1, ?, ?, ?, ?, ?, ?)
            """,
            (page_id, payload.title, body_html, "Initial creation", payload.author, origin, now),
        )
        row = conn.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()

    base_url = str(request.base_url).rstrip("/")
    serialized = _serialize_page(row, base_url)
    asyncio.create_task(
        _dispatch_webhooks(
            "page_created",
            {
                "page_id": str(page_id),
                "space_key": space_key,
                "title": payload.title,
                "version": 1,
                "body_html": body_html,
                "author": payload.author,
                "origin": origin,
            },
        )
    )
    return serialized


@app.get("/wiki/rest/api/content/search")
def search_content(request: Request, cql: str = Query(default="")) -> dict[str, Any]:
    space_match = re.search(r'space\s*=\s*["\']?([A-Za-z0-9_-]+)["\']?', cql, re.IGNORECASE)
    text_match = re.search(r'(?:text|title)\s*~\s*["\']([^"\']+)["\']', cql, re.IGNORECASE)

    sql = "SELECT * FROM pages WHERE 1=1"
    params: list[Any] = []
    if space_match:
        sql += " AND space_key = ?"
        params.append(space_match.group(1).upper())
    if text_match:
        term = f"%{text_match.group(1)}%"
        sql += " AND (title LIKE ? OR body_html LIKE ?)"
        params.extend([term, term])
    sql += " ORDER BY updated_at DESC LIMIT 50"

    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()
    base_url = str(request.base_url).rstrip("/")
    return {"results": [_serialize_page(r, base_url) for r in rows], "size": len(rows)}


@app.get("/wiki/rest/api/content/{page_id}")
def get_content(page_id: int, request: Request) -> dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Page not found")
    base_url = str(request.base_url).rstrip("/")
    return _serialize_page(row, base_url)


@app.put("/wiki/rest/api/content/{page_id}")
async def update_content(
    page_id: int,
    payload: ContentUpdate,
    request: Request,
    x_analyst_hub_origin: Optional[str] = Header(default=None),
) -> dict[str, Any]:
    storage = (payload.body or {}).get("storage", {})
    new_body_html = storage.get("value", "")
    version_msg = (payload.version or {}).get("message", "Updated page")
    origin = "self" if x_analyst_hub_origin == "self" else "human"
    now = _now()

    with db_session() as conn:
        existing = conn.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Page not found")

        prev_version = existing["version"]
        prev_body_html = existing["body_html"]
        new_version = prev_version + 1

        if payload.metadata is not None:
            labels_raw = payload.metadata.get("labels", {}).get("results", [])
            labels = [item["name"] if isinstance(item, dict) else str(item) for item in labels_raw]
            labels_json = json.dumps(labels, ensure_ascii=False)
        else:
            labels_json = existing["labels_json"]

        conn.execute(
            """
            UPDATE pages
            SET title = ?, body_html = ?, labels_json = ?, version = ?, author = ?, updated_at = ?
            WHERE id = ?
            """,
            (payload.title, new_body_html, labels_json, new_version, payload.author, now, page_id),
        )
        conn.execute(
            """
            INSERT INTO page_versions (page_id, version, title, body_html, version_message, author, origin, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (page_id, new_version, payload.title, new_body_html, version_msg, payload.author, origin, now),
        )
        row = conn.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()

    base_url = str(request.base_url).rstrip("/")
    serialized = _serialize_page(row, base_url)
    asyncio.create_task(
        _dispatch_webhooks(
            "page_updated",
            {
                "page_id": str(page_id),
                "space_key": row["space_key"],
                "title": payload.title,
                "version": new_version,
                "previous_version": prev_version,
                "body_html": new_body_html,
                "previous_body_html": prev_body_html,
                "version_message": version_msg,
                "author": payload.author,
                "origin": origin,
            },
        )
    )
    return serialized


@app.get("/wiki/rest/api/content/{page_id}/version")
def get_page_versions(page_id: int) -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM page_versions WHERE page_id = ? ORDER BY version DESC",
            (page_id,),
        ).fetchall()
    return {
        "results": [
            {
                "number": r["version"],
                "title": r["title"],
                "message": r["version_message"],
                "by": {"displayName": r["author"]},
                "origin": r["origin"],
                "when": r["created_at"],
                "body_html": r["body_html"],
            }
            for r in rows
        ]
    }


@app.post("/wiki/rest/api/content/{page_id}/comments")
def add_comment(page_id: int, payload: CommentCreate) -> dict[str, Any]:
    now = _now()
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM pages WHERE id = ?", (page_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Page not found")
        cur = conn.execute(
            "INSERT INTO page_comments (page_id, author, body, created_at) VALUES (?, ?, ?, ?)",
            (page_id, payload.author, payload.body, now),
        )
        cid = cur.lastrowid
    return {"id": cid, "page_id": page_id, "author": payload.author, "body": payload.body, "created_at": now}


@app.get("/wiki/rest/api/content/{page_id}/comments")
def list_comments(page_id: int) -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM page_comments WHERE page_id = ? ORDER BY id ASC",
            (page_id,),
        ).fetchall()
    return {"results": [dict(r) for r in rows]}


@app.get("/wiki/rest/api/webhooks")
def list_webhooks() -> dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM webhooks ORDER BY id ASC").fetchall()
    return {
        "results": [
            {
                "id": r["id"],
                "url": r["url"],
                "events": json.loads(r["events_json"] or "[]"),
                "active": bool(r["active"]),
            }
            for r in rows
        ]
    }


@app.post("/wiki/rest/api/webhooks")
def register_webhook(payload: WebhookCreate) -> dict[str, Any]:
    now = _now()
    events_json = json.dumps(payload.events)
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM webhooks WHERE url = ?", (payload.url,)).fetchone()
        if existing:
            conn.execute(
                "UPDATE webhooks SET events_json = ?, active = 1 WHERE id = ?",
                (events_json, existing["id"]),
            )
            wid = existing["id"]
        else:
            cur = conn.execute(
                "INSERT INTO webhooks (url, events_json, active, created_at) VALUES (?, ?, 1, ?)",
                (payload.url, events_json, now),
            )
            wid = cur.lastrowid
    return {"id": wid, "url": payload.url, "events": payload.events, "active": True}


@app.get("/", response_class=HTMLResponse)
def web_home() -> RedirectResponse:
    with db_session() as conn:
        row = conn.execute("SELECT id, space_key FROM pages ORDER BY id ASC LIMIT 1").fetchone()
    if row:
        return RedirectResponse(url=f"/wiki/spaces/{row['space_key']}/pages/{row['id']}")
    return RedirectResponse(url="/wiki/ui")


@app.get("/wiki/spaces/{space_key}/pages/{page_id}", response_class=HTMLResponse)
@app.get("/wiki/ui", response_class=HTMLResponse)
def confluence_web_ui(space_key: Optional[str] = None, page_id: Optional[int] = None) -> HTMLResponse:
    html = """<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Test Confluence Sandbox — Analytic HUB</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f4f5f7; color: #172b4d; }
    header { height: 56px; background: #0052cc; color: #fff; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; }
    header h1 { font-size: 16px; margin: 0; font-weight: 600; display: flex; align-items: center; gap: 10px; }
    .badge { background: rgba(255,255,255,0.2); padding: 3px 8px; border-radius: 999px; font-size: 11px; }
    .layout { display: grid; grid-template-columns: 290px 1fr; min-height: calc(100vh - 56px); }
    aside { background: #ffffff; border-right: 1px solid #dfe1e6; padding: 16px; overflow-y: auto; }
    main { padding: 28px 40px; max-width: 980px; }
    .space-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: #5e6c84; margin: 16px 0 6px; }
    .page-link { display: block; padding: 7px 10px; border-radius: 6px; color: #172b4d; text-decoration: none; font-size: 13px; margin-bottom: 2px; }
    .page-link:hover { background: #ebecf0; }
    .page-link.active { background: #deebff; color: #0052cc; font-weight: 600; }
    .card { background: #fff; border: 1px solid #dfe1e6; border-radius: 8px; padding: 24px 28px; box-shadow: 0 1px 2px rgba(9,30,66,.06); }
    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; gap: 12px; flex-wrap: wrap; }
    .meta { font-size: 12px; color: #5e6c84; }
    .btn { border: none; border-radius: 5px; padding: 8px 14px; font-size: 13px; font-weight: 500; cursor: pointer; background: #ebecf0; color: #172b4d; }
    .btn-primary { background: #0052cc; color: #fff; }
    .btn-primary:hover { background: #0747a6; }
    .btn-warn { background: #ffab00; color: #172b4d; }
    .labels { display: flex; gap: 6px; margin: 8px 0 16px; flex-wrap: wrap; }
    .label { background: #dfe1e6; color: #42526e; padding: 2px 8px; border-radius: 4px; font-size: 11px; }
    .content-body { line-height: 1.65; }
    .content-body code { background: #f4f5f7; padding: 2px 5px; border-radius: 3px; font-size: 12px; }
    .content-body table { width: 100%; border-collapse: collapse; margin: 12px 0; }
    .content-body th, .content-body td { border: 1px solid #dfe1e6; padding: 8px 10px; text-align: left; }
    .content-body th { background: #f4f5f7; }
    .editor-box { display: none; margin-top: 16px; border-top: 1px solid #dfe1e6; padding-top: 16px; }
    .editor-box input, .editor-box textarea { width: 100%; border: 1px solid #c1c7d0; border-radius: 5px; padding: 8px 10px; font-family: inherit; margin-bottom: 10px; }
    .editor-box textarea { min-height: 240px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .versions { margin-top: 20px; font-size: 12px; }
    .version-row { padding: 8px 10px; border-bottom: 1px solid #ebecf0; display: flex; justify-content: space-between; gap: 10px; }
    .origin-pill { font-size: 10px; padding: 2px 6px; border-radius: 4px; background: #e3fcef; color: #006644; }
    .origin-pill.human { background: #fffae6; color: #974f0c; }
    .toast { position: fixed; bottom: 18px; right: 18px; background: #006644; color: #fff; padding: 10px 16px; border-radius: 6px; display: none; font-size: 13px; }
  </style>
</head>
<body>
  <header>
    <h1>Confluence Sandbox <span class="badge">Local REST API :8090</span></h1>
    <div style="display:flex;gap:8px;align-items:center;">
      <button class="btn" onclick="openNewPage()">+ Новая страница</button>
      <a class="btn btn-primary" href="__ANALYTIC_HUB_UI_URL__" style="text-decoration:none;">Открыть Analytic HUB</a>
    </div>
  </header>
  <div class="layout">
    <aside id="sidebar">Загрузка пространств...</aside>
    <main>
      <div class="card" id="page-card">
        <div class="toolbar">
          <div>
            <div class="meta" id="page-meta">Загрузка...</div>
            <h2 id="page-title" style="margin:4px 0 0;">...</h2>
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn" onclick="toggleEdit()">Редактировать</button>
            <button class="btn" onclick="loadVersions()">История версий</button>
          </div>
        </div>
        <div class="labels" id="page-labels"></div>
        <div class="content-body" id="page-body"></div>

        <div class="editor-box" id="editor-box">
          <h3 style="margin-top:0;">Редактирование страницы (отправит Webhook в Watchdog при сохранении)</h3>
          <input id="edit-title" placeholder="Заголовок страницы" />
          <textarea id="edit-html" placeholder="HTML контент"></textarea>
          <input id="edit-msg" placeholder="Комментарий к версии (например: Обновлён SLA до 99.9%)" />
          <div style="display:flex;gap:8px;">
            <button class="btn btn-primary" onclick="saveEdit()">Сохранить в Confluence</button>
            <button class="btn" onclick="toggleEdit()">Отмена</button>
          </div>
        </div>

        <div class="versions" id="versions-box"></div>
      </div>

      <div class="card" id="new-page-card" style="display:none;margin-top:20px;">
        <h3 style="margin-top:0;">Создать новую страницу</h3>
        <input id="new-space" placeholder="Ключ пространства (PAY или AUTH)" value="PAY" style="width:100%;padding:8px;margin-bottom:8px;border:1px solid #c1c7d0;border-radius:4px;" />
        <input id="new-title" placeholder="Заголовок" style="width:100%;padding:8px;margin-bottom:8px;border:1px solid #c1c7d0;border-radius:4px;" />
        <textarea id="new-html" placeholder="<p>Текст страницы...</p>" style="width:100%;min-height:140px;padding:8px;margin-bottom:8px;border:1px solid #c1c7d0;border-radius:4px;"></textarea>
        <button class="btn btn-primary" onclick="createNewPage()">Создать</button>
        <button class="btn" onclick="document.getElementById('new-page-card').style.display='none'">Закрыть</button>
      </div>
    </main>
  </div>
  <div class="toast" id="toast"></div>
  <script>
    let currentPage = null;
    const initialPageId = __PAGE_ID__;

    function showToast(msg) {
      const t = document.getElementById('toast');
      t.textContent = msg;
      t.style.display = 'block';
      setTimeout(() => t.style.display = 'none', 3000);
    }

    async function loadSidebar(activeId) {
      const [spRes, pgRes] = await Promise.all([
        fetch('/wiki/rest/api/space').then(r => r.json()),
        fetch('/wiki/rest/api/content?limit=200').then(r => r.json())
      ]);
      const pagesBySpace = {};
      for (const p of pgRes.results) {
        const k = p.space.key;
        pagesBySpace[k] = pagesBySpace[k] || [];
        pagesBySpace[k].push(p);
      }
      let html = '';
      for (const s of spRes.results) {
        html += `<div class="space-title">${s.key} · ${s.name}</div>`;
        for (const p of (pagesBySpace[s.key] || [])) {
          const cls = String(p.id) === String(activeId) ? 'page-link active' : 'page-link';
          html += `<a class="${cls}" href="/wiki/spaces/${s.key}/pages/${p.id}" onclick="event.preventDefault(); selectPage('${p.id}')">${p.title} <span style="color:#5e6c84;">v${p.version.number}</span></a>`;
        }
      }
      document.getElementById('sidebar').innerHTML = html;
    }

    async function selectPage(id) {
      const page = await fetch(`/wiki/rest/api/content/${id}`).then(r => r.json());
      currentPage = page;
      history.replaceState(null, '', `/wiki/spaces/${page.space.key}/pages/${page.id}`);
      document.getElementById('page-meta').textContent = `Пространство ${page.space.key} · ID #${page.id} · Версия ${page.version.number} · Автор: ${page.version.by.displayName}`;
      document.getElementById('page-title').textContent = page.title;
      document.getElementById('page-body').innerHTML = page.body.storage.value;
      const labels = (page.metadata?.labels?.results || []).map(l => `<span class="label">${l.name}</span>`).join('');
      document.getElementById('page-labels').innerHTML = labels;
      document.getElementById('edit-title').value = page.title;
      document.getElementById('edit-html').value = page.body.storage.value;
      document.getElementById('edit-msg').value = '';
      document.getElementById('editor-box').style.display = 'none';
      document.getElementById('versions-box').innerHTML = '';
      await loadSidebar(page.id);
    }

    function toggleEdit() {
      const box = document.getElementById('editor-box');
      box.style.display = box.style.display === 'none' ? 'block' : 'none';
    }

    async function saveEdit() {
      if (!currentPage) return;
      const res = await fetch(`/wiki/rest/api/content/${currentPage.id}`, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          title: document.getElementById('edit-title').value,
          body: { storage: { value: document.getElementById('edit-html').value, representation: 'storage' } },
          version: { number: currentPage.version.number + 1, message: document.getElementById('edit-msg').value || 'Manual UI edit' },
          author: 'Confluence User'
        })
      });
      if (res.ok) {
        const updated = await res.json();
        showToast('Сохранено (v' + updated.version.number + ') — Webhook отправлен');
        await selectPage(updated.id);
      }
    }

    async function loadVersions() {
      if (!currentPage) return;
      const data = await fetch(`/wiki/rest/api/content/${currentPage.id}/version`).then(r => r.json());
      let html = '<h4>История версий</h4>';
      for (const v of data.results) {
        html += `<div class="version-row"><div><strong>v${v.number}</strong> — ${v.message || '(без комментария)'} <span class="origin-pill ${v.origin}">${v.origin}</span></div><div class="meta">${v.by.displayName} · ${v.when.slice(0,19).replace('T',' ')}</div></div>`;
      }
      document.getElementById('versions-box').innerHTML = html;
    }

    function openNewPage() {
      document.getElementById('new-page-card').style.display = 'block';
    }

    async function createNewPage() {
      const spaceKey = document.getElementById('new-space').value.trim().toUpperCase();
      const title = document.getElementById('new-title').value.trim();
      const bodyHtml = document.getElementById('new-html').value;
      if (!spaceKey || !title) return;
      const res = await fetch('/wiki/rest/api/content', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          title,
          space: { key: spaceKey },
          body: { storage: { value: bodyHtml, representation: 'storage' } },
          author: 'Confluence User'
        })
      });
      if (res.ok) {
        const p = await res.json();
        document.getElementById('new-page-card').style.display = 'none';
        showToast('Страница создана');
        await selectPage(p.id);
      }
    }

    (async function init() {
      if (initialPageId) {
        await selectPage(initialPageId);
      } else {
        const list = await fetch('/wiki/rest/api/content?limit=1').then(r => r.json());
        if (list.results.length > 0) await selectPage(list.results[0].id);
        else await loadSidebar(null);
      }
    })();
  </script>
</body>
</html>
"""
    html = html.replace("__PAGE_ID__", str(page_id) if page_id else "null")
    html = html.replace("__ANALYTIC_HUB_UI_URL__", os.environ.get("ANALYTIC_HUB_UI_URL", "http://localhost:3000"))
    return HTMLResponse(content=html)
