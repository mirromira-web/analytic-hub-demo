from __future__ import annotations

from pathlib import Path
from typing import Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


def _build_engine(db_url: str):
    is_sqlite = db_url.startswith("sqlite")
    if is_sqlite and ":///" in db_url and ":memory:" not in db_url:
        raw_path = db_url.split("///", 1)[1]
        Path(raw_path).parent.mkdir(parents=True, exist_ok=True)
    connect_args = {"check_same_thread": False} if is_sqlite else {}
    eng = create_engine(db_url, connect_args=connect_args, future=True)

    if is_sqlite:
        @event.listens_for(eng, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return eng


engine = _build_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def _ensure_sqlite_columns(conn) -> None:
    migrations: dict[str, list[tuple[str, str]]] = {
        "incoming_events": [
            ("is_read", "BOOLEAN NOT NULL DEFAULT 0"),
        ],
        "documents": [
            ("folder_name", "VARCHAR(160) NOT NULL DEFAULT 'Документация'"),
            ("parent_doc_id", "INTEGER"),
            ("sort_order", "INTEGER NOT NULL DEFAULT 0"),
            ("is_diagram_default", "BOOLEAN NOT NULL DEFAULT 0"),
            ("blocks_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("inserted_diagrams_json", "TEXT NOT NULL DEFAULT '[]'"),
        ],
    }
    for table_name, cols in migrations.items():
        existing = {
            row[1]
            for row in conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
        }
        for col_name, col_def in cols:
            if col_name not in existing:
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))


def init_db(target_engine=None) -> None:
    eng = target_engine or engine
    # Ensure all models are imported before create_all
    from . import models  # noqa: F401

    Base.metadata.create_all(bind=eng)
    if str(eng.url).startswith("sqlite"):
        with eng.begin() as conn:
            _ensure_sqlite_columns(conn)
            conn.execute(
                text(
                    """
                    CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
                        chunk_id UNINDEXED,
                        project_id UNINDEXED,
                        content
                    );
                    """
                )
            )


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
