from __future__ import annotations

import json
import re
from typing import Any, Optional

import numpy as np
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..llm.client import local_embed
from ..models import Document, IncomingEvent, Project, RagChunk


def _sanitize_fts_query(query: str) -> str:
    tokens = re.findall(r"[A-Za-zА-Яа-яЁё0-9_]{2,}", query)
    if not tokens:
        return ""
    unique = list(dict.fromkeys(tokens))[:14]
    return " OR ".join(unique)


def chunk_text(content: str, max_chars: int = 700, overlap: int = 100) -> list[str]:
    text_clean = (content or "").strip()
    if not text_clean:
        return []
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", text_clean) if p.strip()]
    chunks: list[str] = []
    buf = ""
    for para in paragraphs:
        if len(buf) + len(para) + 2 <= max_chars:
            buf = f"{buf}\n\n{para}".strip() if buf else para
        else:
            if buf:
                chunks.append(buf)
            if len(para) <= max_chars:
                buf = para
            else:
                step = max(100, max_chars - overlap)
                for i in range(0, len(para), step):
                    chunks.append(para[i : i + max_chars])
                buf = ""
    if buf:
        chunks.append(buf)
    return chunks


def _pack_vector(vec: list[float]) -> bytes:
    return np.asarray(vec, dtype=np.float32).tobytes()


def _unpack_vector(blob: bytes) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.float32)


def _delete_existing_chunks(db: Session, source_kind: str, source_id: int) -> None:
    existing = db.scalars(
        select(RagChunk).where(RagChunk.source_kind == source_kind, RagChunk.source_id == source_id)
    ).all()
    if not existing:
        return
    ids = [c.id for c in existing]
    for cid in ids:
        if str(db.bind.url).startswith("sqlite"):
            db.execute(text("DELETE FROM rag_chunks_fts WHERE chunk_id = :cid"), {"cid": cid})
    db.query(RagChunk).filter(RagChunk.id.in_(ids)).delete(synchronize_session=False)
    db.flush()


def index_chunks(
    db: Session,
    project_id: int,
    source_kind: str,
    source_id: int,
    source_label: str,
    full_text: str,
    metadata: Optional[dict[str, Any]] = None,
    node_ids: Optional[list[int]] = None,
) -> list[RagChunk]:
    _delete_existing_chunks(db, source_kind, source_id)
    pieces = chunk_text(full_text)
    if not pieces:
        db.commit()
        return []

    vectors = local_embed(pieces)
    created: list[RagChunk] = []
    meta_json = json.dumps(metadata or {}, ensure_ascii=False)
    nodes_json = json.dumps(node_ids or [], ensure_ascii=False)

    for idx, (piece, vec) in enumerate(zip(pieces, vectors)):
        chunk = RagChunk(
            project_id=project_id,
            source_kind=source_kind,
            source_id=source_id,
            source_label=source_label,
            chunk_index=idx,
            content=piece,
            metadata_json=meta_json,
            node_ids_json=nodes_json,
            embedding_blob=_pack_vector(vec),
        )
        db.add(chunk)
        db.flush()
        if str(db.bind.url).startswith("sqlite"):
            db.execute(
                text("INSERT INTO rag_chunks_fts (chunk_id, project_id, content) VALUES (:cid, :pid, :content)"),
                {"cid": chunk.id, "pid": project_id, "content": piece},
            )
        created.append(chunk)

    db.commit()
    return created


def index_event(db: Session, event: IncomingEvent, node_ids: Optional[list[int]] = None) -> list[RagChunk]:
    header = f"[{event.source_type}] {event.title}"
    if event.sender:
        header += f" (От: {event.sender})"
    return index_chunks(
        db=db,
        project_id=event.project_id,
        source_kind="event",
        source_id=event.id,
        source_label=f"ev:{event.id} · {event.title}",
        full_text=f"{header}\n\n{event.raw_text}",
        metadata={"source_type": event.source_type, "sender": event.sender},
        node_ids=node_ids,
    )


def index_document(db: Session, doc: Document, node_ids: Optional[list[int]] = None) -> list[RagChunk]:
    label = f"doc:{doc.id} · {doc.title}"
    if doc.confluence_page_id:
        label += f" [Confluence #{doc.confluence_page_id} v{doc.confluence_version or doc.version}]"
    return index_chunks(
        db=db,
        project_id=doc.project_id,
        source_kind="document",
        source_id=doc.id,
        source_label=label,
        full_text=f"# {doc.title}\n\n{doc.content_md}",
        metadata={"doc_type": doc.doc_type, "confluence_page_id": doc.confluence_page_id},
        node_ids=node_ids,
    )


def _search_local_chunks(
    db: Session,
    query: str,
    project_id: Optional[int] = None,
    top_k: int = 8,
) -> list[dict[str, Any]]:
    stmt = select(RagChunk)
    if project_id is not None:
        stmt = stmt.where(RagChunk.project_id == project_id)
    all_chunks = db.scalars(stmt).all()

    rrf_scores: dict[int, float] = {}
    chunks_by_id = {c.id: c for c in all_chunks}

    fts_q = _sanitize_fts_query(query)
    if fts_q and str(db.bind.url).startswith("sqlite"):
        try:
            if project_id is not None:
                rows = db.execute(
                    text(
                        """
                        SELECT chunk_id, bm25(rag_chunks_fts) AS rank
                        FROM rag_chunks_fts
                        WHERE rag_chunks_fts MATCH :q AND project_id = :pid
                        ORDER BY rank ASC
                        LIMIT 20
                        """
                    ),
                    {"q": fts_q, "pid": project_id},
                ).fetchall()
            else:
                rows = db.execute(
                    text(
                        """
                        SELECT chunk_id, bm25(rag_chunks_fts) AS rank
                        FROM rag_chunks_fts
                        WHERE rag_chunks_fts MATCH :q
                        ORDER BY rank ASC
                        LIMIT 20
                        """
                    ),
                    {"q": fts_q},
                ).fetchall()
            for rank_idx, row in enumerate(rows):
                cid = int(row[0])
                if cid in chunks_by_id:
                    rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (60.0 + rank_idx + 1)
        except Exception:
            pass

    if all_chunks:
        q_vec = np.asarray(local_embed([query])[0], dtype=np.float32)
        scored_vecs: list[tuple[int, float]] = []
        for c in all_chunks:
            if not c.embedding_blob:
                continue
            c_vec = _unpack_vector(c.embedding_blob)
            sim = float(np.dot(q_vec, c_vec))
            scored_vecs.append((c.id, sim))
        scored_vecs.sort(key=lambda x: x[1], reverse=True)
        for rank_idx, (cid, _sim) in enumerate(scored_vecs[:20]):
            rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (60.0 + rank_idx + 1)

    ranked_ids = sorted(rrf_scores.keys(), key=lambda cid: rrf_scores[cid], reverse=True)[:top_k]
    selected_chunks = [chunks_by_id[cid] for cid in ranked_ids if cid in chunks_by_id]

    return [
        {
            "chunk_id": c.id,
            "source_kind": c.source_kind,
            "source_id": c.source_id,
            "source_label": c.source_label,
            "citation": f"[{'ev' if c.source_kind == 'event' else 'doc'}:{c.source_id}]",
            "score": round(rrf_scores.get(c.id, 0.0), 5),
            "content": c.content,
        }
        for c in selected_chunks
    ]


def retrieve_context(
    db: Session,
    query: str,
    project_id: Optional[int] = None,
    top_k: int = 8,
) -> dict[str, Any]:
    """Sync chunk-only retrieval helper."""
    formatted_chunks = _search_local_chunks(db, query, project_id=project_id, top_k=top_k)
    lines = ["=== ИСТОЧНИКИ RAG ==="]
    for ch in formatted_chunks:
        lines.append(f"{ch['citation']} ({ch['source_label']}):\n{ch['content']}")
    return {
        "query": query,
        "chunks": formatted_chunks,
        "nodes": [],
        "edges": [],
        "context_text": "\n".join(lines),
    }


async def retrieve_context_async(
    db: Session,
    query: str,
    project_id: Optional[int] = None,
    top_k: int = 8,
    om_client: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    """Hybrid GraphRAG combining Analytic HUB FTS5/Vector chunks + live OpenMetadata ontology & lineage."""
    formatted_chunks = _search_local_chunks(db, query, project_id=project_id, top_k=top_k)
    om = om_client or openmetadata_connector
    domain_name: Optional[str] = None
    if project_id is not None:
        proj = db.get(Project, project_id)
        if proj:
            domain_name = proj.code

    om_nodes: list[dict[str, Any]] = []
    om_edges: list[dict[str, Any]] = []
    try:
        graph = await om.get_unified_graph(domain_name=domain_name)
        om_nodes = graph.get("nodes") or []
        om_edges = graph.get("edges") or []
    except Exception:
        pass

    lines: list[str] = ["=== ОНТОЛОГИЯ OPENMETADATA ==="]
    for n in om_nodes[:25]:
        tags_str = ", ".join(n.get("tags") or [])
        lines.append(
            f"[om:{n['fqn']}] ({n['entity_type']} | {n['domain']} | {n.get('fact_kind', '')}) "
            f"{n['title']} [status={n['status']}, v={n['version']}, tags={tags_str}]: {n['summary']}"
        )
    lines.append("\n=== ИСТОЧНИКИ RAG (События и Confluence) ===")
    for ch in formatted_chunks:
        lines.append(f"{ch['citation']} ({ch['source_label']}):\n{ch['content']}")

    return {
        "query": query,
        "chunks": formatted_chunks,
        "nodes": om_nodes,
        "edges": om_edges,
        "context_text": "\n".join(lines),
    }
