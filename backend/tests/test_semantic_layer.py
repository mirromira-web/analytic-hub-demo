from __future__ import annotations

import importlib
import importlib.util
import sys
from pathlib import Path

import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
OM_SANDBOX_DIR = ROOT_DIR / "openmetadata-sandbox"
sys.path.insert(0, str(BACKEND_DIR))

from app.connectors.openmetadata_connector import OpenMetadataConnector
from app.database import init_db
from app.models import IncomingEvent, Project
from app.semantic import rag_service


def _load_om_sandbox(db_path: Path):
    for name in list(sys.modules.keys()):
        if name.startswith("om_sandbox_app"):
            del sys.modules[name]
    spec = importlib.util.spec_from_file_location(
        "om_sandbox_app",
        OM_SANDBOX_DIR / "app" / "__init__.py",
        submodule_search_locations=[str(OM_SANDBOX_DIR / "app")],
    )
    pkg = importlib.util.module_from_spec(spec)
    sys.modules["om_sandbox_app"] = pkg
    spec.loader.exec_module(pkg)
    db_mod = importlib.import_module("om_sandbox_app.database")
    seed_mod = importlib.import_module("om_sandbox_app.seed")
    main_mod = importlib.import_module("om_sandbox_app.main")
    db_mod.init_db()
    seed_mod.seed_initial_data()
    return main_mod.app


@pytest.fixture()
def semantic_env(tmp_path, monkeypatch):
    db_file = tmp_path / "test_semantic.db"
    om_db = tmp_path / "test_om.db"
    monkeypatch.setenv("OPENMETADATA_DB_PATH", str(om_db))

    eng = create_engine(f"sqlite:///{db_file.as_posix()}", connect_args={"check_same_thread": False})
    init_db(eng)
    Session = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    om_app = _load_om_sandbox(om_db)
    om_client = OpenMetadataConnector(
        base_url="http://test-om/api/v1",
        transport=httpx.ASGITransport(app=om_app),
    )

    with Session() as db:
        yield db, om_client


@pytest.mark.asyncio
async def test_openmetadata_versioning_dynamic_tags_and_lineage_blast_radius(semantic_env):
    _db, om = semantic_env

    # Dynamic classification tag creation
    tag_res = await om.ensure_tag("Compliance", "GDPR")
    assert tag_res["tagFQN"] == "Compliance.GDPR"

    # Graph seeded with AUTH-CORE & PAY-2026
    graph = await om.get_unified_graph()
    auth_api = next(n for n in graph["nodes"] if n["fqn"] == "AUTH-CORE.sso.oauth_token_v1")
    assert auth_api["version"] == 0.1

    # Update API endpoint -> version increments to 0.2 and history tracks 2 versions
    updated = await om.upsert_entity(
        entity_type="apiEndpoint",
        fqn="AUTH-CORE.sso.oauth_token_v1",
        domain_name="AUTH-CORE",
        display_name="POST /api/v2/oauth/token",
        description="Deprecated card_token_v1, use token_v2",
        status="breaking_change",
        tags=["Compliance.GDPR"],
        change_description="Breaking update",
    )
    assert updated["version"] == 0.2
    versions = await om.get_entity_versions(updated["id"])
    assert len(versions) == 2

    # Lineage downstream blast radius from AUTH-CORE.sso.oauth_token_v1 reaches PAY-2026!
    impacted = await om.find_downstream_impact(updated["id"], max_hops=3)
    assert any(item["project_code"] == "PAY-2026" for item in impacted)


@pytest.mark.asyncio
async def test_hybrid_rag_combines_fts5_vectors_and_openmetadata(semantic_env):
    db, om = semantic_env
    p_pay = Project(code="PAY-2026", name="Gateway", confluence_space_key="PAY")
    db.add(p_pay)
    db.commit()

    ev = IncomingEvent(
        project_id=p_pay.id,
        source_type="email",
        title="SLA и токенизация 3DS",
        sender="Игорь Морозов",
        raw_text="Для PAY-2026 требуется SLA 99.5% и согласование 3DS (PCI DSS 4.0) до пятницы!",
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)

    chunks = rag_service.index_event(db, ev)
    assert len(chunks) == 1

    # Special chars in query must not break FTS5, and OpenMetadata nodes are pulled into ContextPack
    ctx = await rag_service.retrieve_context_async(
        db, "PAY-2026 SLA 99.5% (3DS): токенизация", project_id=p_pay.id, om_client=om
    )
    assert len(ctx["chunks"]) == 1
    assert any(n["fqn"] == "PAY-2026.gateway.authorize_3ds" for n in ctx["nodes"])
    assert "[om:PAY-2026.gateway.authorize_3ds]" in ctx["context_text"]
