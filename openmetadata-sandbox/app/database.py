from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BASE_DIR / "data" / "openmetadata.db"


def get_db_path() -> Path:
    env_path = os.environ.get("OPENMETADATA_DB_PATH")
    if env_path:
        p = Path(env_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    DEFAULT_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    return DEFAULT_DB_PATH


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(get_db_path()), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS domains (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                owner TEXT DEFAULT 'Аналитик',
                version REAL NOT NULL DEFAULT 0.1,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS entities (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entity_type TEXT NOT NULL, -- apiEndpoint | glossaryTerm | service
                fqn TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                display_name TEXT NOT NULL,
                domain_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                owner TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'active',
                tags_json TEXT NOT NULL DEFAULT '[]',
                custom_properties_json TEXT NOT NULL DEFAULT '{}',
                version REAL NOT NULL DEFAULT 0.1,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS entity_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
                version REAL NOT NULL,
                display_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                status TEXT NOT NULL,
                tags_json TEXT NOT NULL DEFAULT '[]',
                custom_properties_json TEXT NOT NULL DEFAULT '{}',
                change_description TEXT DEFAULT '',
                updated_by TEXT DEFAULT 'system',
                origin TEXT NOT NULL DEFAULT 'human',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS lineage_edges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                from_entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
                to_entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
                description TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                UNIQUE(from_entity_id, to_entity_id)
            );

            CREATE TABLE IF NOT EXISTS classifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                is_dynamic INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS event_subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                endpoint_url TEXT NOT NULL,
                event_types_json TEXT NOT NULL DEFAULT '["entityCreated","entityUpdated","lineageUpdated"]',
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            """
        )
