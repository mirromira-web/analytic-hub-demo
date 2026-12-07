from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import watchdog_agent
from ..database import get_db
from ..models import WatchdogAlert, WatchedDependency
from ..schemas import WatchdogDependencyCreate, WatchdogSignalRequest

router = APIRouter(prefix="/api/watchdog", tags=["watchdog"])


@router.get("/dependencies")
def list_dependencies(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    stmt = select(WatchedDependency).order_by(WatchedDependency.id.asc())
    if project_id is not None:
        stmt = stmt.where(WatchedDependency.project_id == project_id)
    rows = db.scalars(stmt).all()
    return [
        {
            "id": d.id,
            "project_id": d.project_id,
            "name": d.name,
            "source_type": d.source_type,
            "target_ref": d.target_ref,
            "linked_node_id": d.linked_node_id,
            "status": d.status,
            "last_checked_at": d.last_checked_at.isoformat() if d.last_checked_at else None,
        }
        for d in rows
    ]


@router.post("/dependencies")
def create_dependency(payload: WatchdogDependencyCreate, db: Session = Depends(get_db)):
    dep = WatchedDependency(
        project_id=payload.project_id,
        name=payload.name,
        source_type=payload.source_type,
        target_ref=payload.target_ref,
        linked_node_id=payload.linked_node_id,
        status="ok",
    )
    db.add(dep)
    db.commit()
    db.refresh(dep)
    return {"id": dep.id, "name": dep.name, "status": dep.status}


@router.post("/run-check")
async def run_watchdog_check(db: Session = Depends(get_db)):
    alerts = await watchdog_agent.run_all_checks(db)
    return {"checked": True, "alerts_created": [a.id for a in alerts]}


@router.post("/simulate-signal")
async def simulate_signal(payload: WatchdogSignalRequest, db: Session = Depends(get_db)):
    dep = db.get(WatchedDependency, payload.dependency_id)
    if not dep:
        raise HTTPException(status_code=404, detail="Dependency not found")
    if not dep.last_hash:
        await watchdog_agent.evaluate_dependency_change(db, dep, "baseline-initial")
    alert = await watchdog_agent.evaluate_dependency_change(
        db, dep, payload.new_payload, change_hint=payload.summary
    )
    return {"alert_id": alert.id if alert else None}


@router.post("/confluence-webhook")
async def receive_confluence_webhook(payload: dict, db: Session = Depends(get_db)):
    return await watchdog_agent.handle_confluence_webhook(db, payload)


@router.post("/openmetadata-webhook")
async def receive_openmetadata_webhook(payload: dict, db: Session = Depends(get_db)):
    return await watchdog_agent.handle_openmetadata_webhook(db, payload)


@router.get("/alerts")
def list_alerts(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    stmt = select(WatchdogAlert).order_by(WatchdogAlert.id.desc())
    if project_id is not None:
        stmt = stmt.where(WatchdogAlert.project_id == project_id)
    rows = db.scalars(stmt).all()
    return [
        {
            "id": a.id,
            "dependency_id": a.dependency_id,
            "project_id": a.project_id,
            "severity": a.severity,
            "title": a.title,
            "summary": a.summary,
            "diff_summary": a.diff_summary,
            "impacted_nodes": json.loads(a.impacted_nodes_json or "[]"),
            "status": a.status,
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in rows
    ]


@router.post("/alerts/{alert_id}/resolve")
def resolve_alert(alert_id: int, db: Session = Depends(get_db)):
    alert = db.get(WatchdogAlert, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    alert.status = "resolved"
    db.commit()
    return {"id": alert.id, "status": alert.status}
