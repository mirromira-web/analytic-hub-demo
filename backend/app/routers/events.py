from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import intake_agent
from ..connectors import demo_simulator
from ..connectors.file_parser import parse_uploaded_file
from ..database import get_db
from ..models import IncomingEvent
from ..schemas import EventIngestRequest, EventReadUpdate

router = APIRouter(tags=["events"])


@router.get("/api/events")
def list_events(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    stmt = select(IncomingEvent).order_by(IncomingEvent.id.desc())
    if project_id is not None:
        stmt = stmt.where(IncomingEvent.project_id == project_id)
    rows = db.scalars(stmt).all()
    return [
        {
            "id": e.id,
            "project_id": e.project_id,
            "source_type": e.source_type,
            "title": e.title,
            "sender": e.sender,
            "participants": json.loads(e.participants_json or "[]"),
            "raw_text": e.raw_text,
            "metadata": json.loads(e.metadata_json or "{}"),
            "processed_summary": e.processed_summary,
            "status": e.status,
            "is_read": bool(e.is_read),
            "created_at": e.created_at.isoformat() if e.created_at else None,
        }
        for e in rows
    ]


@router.patch("/api/events/{event_id}/read")
def set_event_read_status(event_id: int, payload: EventReadUpdate, db: Session = Depends(get_db)):
    ev = db.get(IncomingEvent, event_id)
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    ev.is_read = payload.is_read
    db.commit()
    db.refresh(ev)
    return {"id": ev.id, "is_read": bool(ev.is_read)}


@router.post("/api/events/ingest")
async def ingest_event(payload: EventIngestRequest, db: Session = Depends(get_db)):
    return await intake_agent.process_incoming_event(
        db=db,
        project_id=payload.project_id,
        source_type=payload.source_type,
        title=payload.title,
        raw_text=payload.raw_text,
        sender=payload.sender,
        participants=payload.participants,
        metadata=payload.metadata,
    )


@router.post("/api/events/upload")
async def upload_event_file(
    file: UploadFile = File(...),
    project_id: Optional[int] = Form(default=None),
    db: Session = Depends(get_db),
):
    raw_bytes = await file.read()
    parsed = parse_uploaded_file(file.filename or "uploaded.txt", raw_bytes)
    return await intake_agent.process_incoming_event(
        db=db,
        project_id=project_id,
        source_type=parsed["source_type"],
        title=parsed["title"],
        raw_text=parsed["raw_text"],
        sender=parsed["sender"],
        participants=parsed["participants"],
        metadata={"filename": file.filename},
    )


@router.post("/api/simulator/trigger/{scenario_key}")
async def trigger_simulator(scenario_key: str, db: Session = Depends(get_db)):
    try:
        return await demo_simulator.trigger_demo_scenario(db, scenario_key)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/simulator/reset-demo")
def reset_demo_state(db: Session = Depends(get_db)):
    return demo_simulator.reset_demo_workspace_state(db)
