from __future__ import annotations

import base64
import html
import re
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import Document
from ..semantic import rag_service


def markdown_to_storage_xhtml(md: str) -> str:
    """Convert Markdown text to clean Confluence Storage Format XHTML."""
    lines = (md or "").splitlines()
    out: list[str] = []
    in_list = False

    def _inline(txt: str) -> str:
        esc = html.escape(txt, quote=False)
        esc = re.sub(r"`([^`]+)`", r"<code>\1</code>", esc)
        esc = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", esc)
        esc = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", esc)
        return esc

    for raw in lines:
        line = raw.rstrip()
        if not line.strip():
            if in_list:
                out.append("</ul>")
                in_list = False
            continue
        if line.startswith("### "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h3>{_inline(line[4:])}</h3>")
        elif line.startswith("## "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h2>{_inline(line[3:])}</h2>")
        elif line.startswith("# "):
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<h1>{_inline(line[2:])}</h1>")
        elif re.match(r"^[-*]\s+", line):
            if not in_list:
                out.append("<ul>")
                in_list = True
            item_text = re.sub(r"^[-*]\s+", "", line)
            out.append(f"<li>{_inline(item_text)}</li>")
        else:
            if in_list:
                out.append("</ul>")
                in_list = False
            out.append(f"<p>{_inline(line)}</p>")

    if in_list:
        out.append("</ul>")
    return "\n".join(out)


def storage_xhtml_to_markdown(xhtml: str) -> str:
    """Convert Confluence Storage XHTML to readable Markdown."""
    text = xhtml or ""
    text = re.sub(r"<h1[^>]*>(.*?)</h1>", r"\n# \1\n", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<h2[^>]*>(.*?)</h2>", r"\n## \1\n", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<h3[^>]*>(.*?)</h3>", r"\n### \1\n", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<li[^>]*>(.*?)</li>", r"- \1\n", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<strong[^>]*>(.*?)</strong>", r"**\1**", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<b[^>]*>(.*?)</b>", r"**\1**", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<code[^>]*>(.*?)</code>", r"`\1`", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<tr[^>]*>(.*?)</tr>", r"\1\n", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<t[hd][^>]*>(.*?)</t[hd]>", r"| \1 ", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<p[^>]*>(.*?)</p>", r"\1\n\n", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


class ConfluenceConnector:
    def __init__(
        self,
        base_url: Optional[str] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.base_url = (base_url or settings.confluence_base_url).rstrip("/")
        self.transport = transport

    def _headers(self, origin_self: bool = True) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if origin_self:
            headers["X-Analyst-Hub-Origin"] = "self"
        if settings.confluence_email and settings.confluence_api_token:
            token = base64.b64encode(
                f"{settings.confluence_email}:{settings.confluence_api_token}".encode("utf-8")
            ).decode("ascii")
            headers["Authorization"] = f"Basic {token}"
        return headers

    def _client(self) -> httpx.AsyncClient:
        if self.transport is not None:
            return httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=15.0)
        return httpx.AsyncClient(base_url=self.base_url, timeout=10.0)

    def _public_page_url(self, page: dict[str, Any]) -> str:
        webui = (page.get("_links") or {}).get("webui", "")
        if webui.startswith("http"):
            return webui
        if settings.public_relative_links and webui.startswith("/"):
            return webui
        root = self.base_url[:-5] if self.base_url.endswith("/wiki") else self.base_url
        return f"{root}{webui}"

    async def register_webhook(self, webhook_url: str) -> bool:
        try:
            async with self._client() as client:
                resp = await client.post(
                    "/rest/api/webhooks",
                    headers=self._headers(origin_self=True),
                    json={"url": webhook_url, "events": ["page_created", "page_updated"]},
                )
                return resp.status_code < 400
        except Exception:
            return False

    async def list_pages(self, space_key: str) -> list[dict[str, Any]]:
        async with self._client() as client:
            resp = await client.get(
                "/rest/api/content",
                params={"spaceKey": space_key.upper(), "limit": 100},
                headers=self._headers(origin_self=True),
            )
            resp.raise_for_status()
            return resp.json().get("results", [])

    async def sync_space_to_project(self, db: Session, project_id: int, space_key: str) -> list[Document]:
        pages = await self.list_pages(space_key)
        synced: list[Document] = []
        now = datetime.now(timezone.utc)

        for p in pages:
            page_id = str(p["id"])
            title = p["title"]
            ver = int((p.get("version") or {}).get("number", 1))
            body_html = ((p.get("body") or {}).get("storage") or {}).get("value", "")
            md = storage_xhtml_to_markdown(body_html)
            page_url = self._public_page_url(p)

            doc = db.scalar(
                select(Document).where(
                    Document.project_id == project_id,
                    Document.confluence_page_id == page_id,
                )
            )
            if doc is None:
                doc = Document(
                    project_id=project_id,
                    doc_type="CONFLUENCE_PAGE",
                    title=title,
                    content_md=md,
                    status="published",
                    version=ver,
                    confluence_space_key=space_key.upper(),
                    confluence_page_id=page_id,
                    confluence_version=ver,
                    confluence_url=page_url,
                    last_synced_at=now,
                )
                db.add(doc)
                db.commit()
                db.refresh(doc)
            else:
                # Update if remote version is newer and doc is not actively held as draft
                if doc.confluence_version != ver or doc.status == "published":
                    doc.title = title
                    doc.content_md = md
                    doc.confluence_version = ver
                    doc.version = max(doc.version, ver)
                    doc.confluence_url = page_url
                    doc.status = "published"
                    doc.last_synced_at = now
                    db.commit()
                    db.refresh(doc)

            rag_service.index_document(db, doc)
            synced.append(doc)

        return synced

    async def publish_draft_to_confluence(
        self,
        db: Session,
        doc: Document,
        space_key: Optional[str] = None,
        labels: Optional[list[str]] = None,
        version_message: str = "Опубликовано из Analytic HUB после аппрува",
    ) -> Document:
        target_space = (space_key or doc.confluence_space_key or "PAY").upper()
        body_html = markdown_to_storage_xhtml(doc.content_md)
        now = datetime.now(timezone.utc)

        async with self._client() as client:
            if doc.confluence_page_id:
                next_ver = (doc.confluence_version or 1) + 1
                resp = await client.put(
                    f"/rest/api/content/{doc.confluence_page_id}",
                    headers=self._headers(origin_self=True),
                    json={
                        "type": "page",
                        "title": doc.title,
                        "body": {"storage": {"value": body_html, "representation": "storage"}},
                        "version": {"number": next_ver, "message": version_message},
                        "author": "Analytic HUB Agent",
                    },
                )
                resp.raise_for_status()
                page_data = resp.json()
            else:
                lbl_items = [{"name": l} for l in (labels or [doc.doc_type.lower()])]
                resp = await client.post(
                    "/rest/api/content",
                    headers=self._headers(origin_self=True),
                    json={
                        "type": "page",
                        "title": doc.title,
                        "space": {"key": target_space},
                        "body": {"storage": {"value": body_html, "representation": "storage"}},
                        "metadata": {"labels": {"results": lbl_items}},
                        "author": "Analytic HUB Agent",
                    },
                )
                resp.raise_for_status()
                page_data = resp.json()

        page_id = str(page_data["id"])
        new_ver = int((page_data.get("version") or {}).get("number", 1))
        page_url = self._public_page_url(page_data)

        doc.confluence_space_key = target_space
        doc.confluence_page_id = page_id
        doc.confluence_version = new_ver
        doc.confluence_url = page_url
        doc.status = "published"
        doc.last_synced_at = now
        db.commit()
        db.refresh(doc)

        rag_service.index_document(db, doc)
        return doc

    async def apply_patch_to_confluence(
        self,
        db: Session,
        doc: Document,
        full_patched_md: str,
        version_message: str = "Автоматическая правка агента после аппрува",
    ) -> Document:
        doc.content_md = full_patched_md
        doc.version += 1
        db.commit()
        db.refresh(doc)

        if doc.confluence_page_id:
            return await self.publish_draft_to_confluence(
                db=db,
                doc=doc,
                space_key=doc.confluence_space_key,
                version_message=version_message,
            )

        # If not yet in Confluence, update local draft and publish or re-index
        rag_service.index_document(db, doc)
        return doc


confluence_connector = ConfluenceConnector()
