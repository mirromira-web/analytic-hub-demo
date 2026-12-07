from __future__ import annotations

import importlib
import importlib.util
import sys
from pathlib import Path

import httpx
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
CONF_SANDBOX_DIR = ROOT_DIR / "confluence-sandbox"
OM_SANDBOX_DIR = ROOT_DIR / "openmetadata-sandbox"

sys.path.insert(0, str(BACKEND_DIR))

from app.agents import doc_agent, grilling_agent, ui_agent, watchdog_agent
from app.connectors import demo_simulator
from app.connectors.confluence_connector import ConfluenceConnector
from app.connectors.openmetadata_connector import OpenMetadataConnector
from app.database import init_db
from app.models import ActionProposal, CalendarEvent, Project
from app.routers.proposals import execute_proposal_approval
from app.schemas import ProposalApproveRequest


def _load_sandbox(pkg_name: str, folder: Path):
    for name in list(sys.modules.keys()):
        if name.startswith(pkg_name):
            del sys.modules[name]
    spec = importlib.util.spec_from_file_location(
        pkg_name,
        folder / "app" / "__init__.py",
        submodule_search_locations=[str(folder / "app")],
    )
    pkg = importlib.util.module_from_spec(spec)
    sys.modules[pkg_name] = pkg
    spec.loader.exec_module(pkg)
    db_mod = importlib.import_module(f"{pkg_name}.database")
    seed_mod = importlib.import_module(f"{pkg_name}.seed")
    main_mod = importlib.import_module(f"{pkg_name}.main")
    db_mod.init_db()
    seed_mod.seed_initial_data()
    return main_mod.app


@pytest.fixture()
def env_setup(tmp_path, monkeypatch):
    backend_db = tmp_path / "backend_test.db"
    conf_db = tmp_path / "conf_test.db"
    om_db = tmp_path / "om_test.db"
    monkeypatch.setenv("CONFLUENCE_DB_PATH", str(conf_db))
    monkeypatch.setenv("OPENMETADATA_DB_PATH", str(om_db))

    eng = create_engine(f"sqlite:///{backend_db.as_posix()}", connect_args={"check_same_thread": False})
    init_db(eng)
    Session = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    conf_app = _load_sandbox("conf_sandbox_app", CONF_SANDBOX_DIR)
    om_app = _load_sandbox("om_sandbox_app", OM_SANDBOX_DIR)

    conf_connector = ConfluenceConnector(
        base_url="http://test-confluence/wiki",
        transport=httpx.ASGITransport(app=conf_app),
    )
    om_connector = OpenMetadataConnector(
        base_url="http://test-om/api/v1",
        transport=httpx.ASGITransport(app=om_app),
    )

    with Session() as db:
        demo_simulator.seed_demo_workspace(db)
        yield db, conf_connector, conf_app, om_connector, om_app


@pytest.mark.asyncio
async def test_email_meeting_without_ontology_clutter_and_confluence_auto_edit(env_setup):
    db, conf_connector, conf_app, om_connector, _om_app = env_setup
    pay = db.scalar(select(Project).where(Project.code == "PAY-2026"))
    assert pay is not None

    # 1. Trigger Email Scenario -> creates status_update + schedule_meeting proposals + Risk in OpenMetadata
    res = await demo_simulator.trigger_demo_scenario(
        db, "email_meeting_request", confluence=conf_connector, om=om_connector
    )
    assert len(res["result"]["proposals_created"]) >= 2

    meet_prop = db.scalar(
        select(ActionProposal).where(
            ActionProposal.project_id == pay.id,
            ActionProposal.proposal_type == "schedule_meeting",
            ActionProposal.status == "pending",
        )
    )
    assert meet_prop is not None

    # Approve meeting -> books CalendarEvent, and NO Meeting node is created in OpenMetadata!
    out = await execute_proposal_approval(
        db,
        meet_prop,
        ProposalApproveRequest(overrides={"selected_slot_index": 1}),
        confluence=conf_connector,
        om=om_connector,
    )
    assert out["effect"]["booked_count"] >= 3
    cal_rows = db.scalars(select(CalendarEvent).where(CalendarEvent.is_booked_by_agent.is_(True))).all()
    assert len(cal_rows) >= 3
    om_graph = await om_connector.get_unified_graph("PAY-2026")
    assert not any("meeting" in (n.get("fact_kind") or "").lower() for n in om_graph["nodes"])

    # 2. Draft created in app -> propose publish -> approve -> created in Confluence Sandbox
    draft = await doc_agent.generate_draft(
        db, pay.id, doc_type="BRD", title="PAY-2026 Бизнес-требования", om=om_connector
    )
    assert draft.status == "draft"
    assert draft.confluence_page_id is None

    pub_prop = doc_agent.create_publish_proposal(db, draft, space_key="PAY")
    pub_out = await execute_proposal_approval(
        db, pub_prop, ProposalApproveRequest(), confluence=conf_connector, om=om_connector
    )
    new_page_id = pub_out["effect"]["confluence_page_id"]
    assert new_page_id is not None

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=conf_app), base_url="http://test-confluence") as c:
        r = await c.get(f"/wiki/rest/api/content/{new_page_id}")
        assert r.status_code == 200
        assert r.json()["title"] == "PAY-2026 Бизнес-требования"

    # 3. Transcript raises SLA to 99.9% -> updates OpenMetadata SLA & proposes Confluence edit -> approve -> Confluence edits v2!
    await demo_simulator.trigger_demo_scenario(
        db, "call_transcript_ontology", confluence=conf_connector, om=om_connector
    )
    om_graph2 = await om_connector.get_unified_graph("PAY-2026")
    sla_node = next(n for n in om_graph2["nodes"] if n["fqn"] == "PAY-2026.glossary.sla_availability")
    assert "99.9%" in sla_node["title"]

    upd_prop = db.scalar(
        select(ActionProposal).where(
            ActionProposal.project_id == pay.id,
            ActionProposal.proposal_type == "update_confluence_page",
            ActionProposal.status == "pending",
        )
    )
    assert upd_prop is not None
    upd_out = await execute_proposal_approval(
        db, upd_prop, ProposalApproveRequest(), confluence=conf_connector, om=om_connector
    )
    assert upd_out["effect"]["confluence_version"] == 2

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=conf_app), base_url="http://test-confluence") as c:
        r = await c.get(f"/wiki/rest/api/content/{upd_out['effect']['confluence_page_id']}")
        assert r.status_code == 200
        assert "99.9%" in r.json()["body"]["storage"]["value"]


@pytest.mark.asyncio
async def test_watchdog_openmetadata_breaking_change_and_echo_prevention(env_setup):
    db, conf_connector, _conf_app, om_connector, _om_app = env_setup
    pay = db.scalar(select(Project).where(Project.code == "PAY-2026"))

    # Breaking change in OpenMetadata AUTH-CORE -> Lineage blast radius -> Watchdog alert + Confluence & OM proposals
    wd_res = await demo_simulator.trigger_demo_scenario(
        db, "watchdog_breaking_change", confluence=conf_connector, om=om_connector
    )
    assert len(wd_res["alerts_created"]) >= 1

    om_prop = db.scalar(
        select(ActionProposal).where(
            ActionProposal.project_id == pay.id,
            ActionProposal.source_agent == "watchdog",
            ActionProposal.proposal_type == "openmetadata_patch",
            ActionProposal.status == "pending",
        )
    )
    assert om_prop is not None
    om_out = await execute_proposal_approval(
        db, om_prop, ProposalApproveRequest(), confluence=conf_connector, om=om_connector
    )
    assert om_out["effect"]["fqn"].startswith("PAY-2026.glossary.risk_wd_")

    # Verify OpenMetadata webhook ignores self-originated edits
    ignored = await watchdog_agent.handle_openmetadata_webhook(
        db,
        {"origin": "self", "domain": "AUTH-CORE", "fqn": "AUTH-CORE.sso.oauth_token_v1", "entityId": 1, "version": 0.3},
        om=om_connector,
    )
    assert ignored["ignored"] is True

    # Verify human edit in OpenMetadata triggers Watchdog alert
    human_evt = await watchdog_agent.handle_openmetadata_webhook(
        db,
        {
            "origin": "human",
            "domain": "AUTH-CORE",
            "fqn": "AUTH-CORE.sso.oauth_token_v1",
            "entityId": 1,
            "version": 0.4,
            "description": "Breaking change by human in OpenMetadata UI",
            "customProperties": {"scope": "payments:token_v3"},
        },
        om=om_connector,
    )
    assert human_evt["ignored"] is False
    assert len(human_evt["alerts_created"]) == 1


@pytest.mark.asyncio
async def test_grilling_chat_live_copilot_and_ui_customizer(env_setup):
    db, _conf_connector, _conf_app, om_connector, _om_app = env_setup
    pay = db.scalar(select(Project).where(Project.code == "PAY-2026"))

    sess = await grilling_agent.start_grilling_session(
        db, pay.id, mode="chat", persona="security_auditor", om=om_connector
    )
    assert len(sess["turns"]) == 1
    updated = await grilling_agent.handle_chat_turn(
        db,
        sess["id"],
        "Ротация ключей 3DS выполняется автоматически каждые 24 часа через KMS с TTL токена 120 сек.",
        om=om_connector,
    )
    assert updated["coverage_pct"] > sess["coverage_pct"]

    live = await grilling_agent.start_grilling_session(
        db, pay.id, mode="live", persona="business_owner", om=om_connector
    )
    cue_res = await grilling_agent.handle_live_utterance(
        db, live["id"], "Заказчик", "Давайте снизим SLA до 99.0% ради экономии бюджета", "00:01:15", om=om_connector
    )
    assert any(c["type"] == "contradiction" for c in cue_res["new_cards"])

    fin = await grilling_agent.finalize_live_session(db, live["id"], om=om_connector)
    assert fin["status"] == "completed"

    v1 = ui_agent.get_active_ui_config(db)
    v2 = await ui_agent.apply_chat_ui_request(
        db, "Сделай светлую компактную тему с изумрудным акцентом и добавь виджет рисков"
    )
    assert v2["config"]["theme"]["preset"] == "light"
    assert v2["config"]["theme"]["density"] == "compact"
    assert v2["config"]["theme"]["accent_color"] == "#10b981"

    rolled = ui_agent.rollback_ui_version(db, v1["version_id"])
    assert rolled["config"]["theme"]["preset"] == "dark"
