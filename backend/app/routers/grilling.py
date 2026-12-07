from __future__ import annotations

import asyncio
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import grilling_agent
from ..connectors import demo_simulator
from ..database import SessionLocal, get_db
from ..models import GrillingSession
from ..schemas import GrillingMessageRequest, GrillingStartRequest, LiveUtteranceRequest

router = APIRouter(tags=["grilling"])


@router.get("/api/grilling")
def list_grilling_sessions(project_id: Optional[int] = Query(default=None), db: Session = Depends(get_db)):
    stmt = select(GrillingSession).order_by(GrillingSession.id.desc())
    if project_id is not None:
        stmt = stmt.where(GrillingSession.project_id == project_id)
    rows = db.scalars(stmt).all()
    return [grilling_agent.serialize_session(db, s) for s in rows]


@router.post("/api/grilling/start")
async def start_session(payload: GrillingStartRequest, db: Session = Depends(get_db)):
    return await grilling_agent.start_grilling_session(
        db=db,
        project_id=payload.project_id,
        mode=payload.mode,
        persona=payload.persona,
        document_id=payload.document_id,
    )


@router.post("/api/grilling/{session_id}/message")
async def send_chat_message(
    session_id: int,
    payload: GrillingMessageRequest,
    db: Session = Depends(get_db),
):
    try:
        return await grilling_agent.handle_chat_turn(db, session_id, payload.content)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/api/grilling/{session_id}/utterance")
async def send_live_utterance_rest(
    session_id: int,
    payload: LiveUtteranceRequest,
    db: Session = Depends(get_db),
):
    try:
        return await grilling_agent.handle_live_utterance(
            db, session_id, payload.speaker, payload.text, payload.timestamp
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/api/grilling/{session_id}/finalize")
async def finalize_session(session_id: int, db: Session = Depends(get_db)):
    try:
        return await grilling_agent.finalize_live_session(db, session_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.websocket("/ws/grilling/{session_id}")
async def grilling_live_ws(websocket: WebSocket, session_id: int):
    await websocket.accept()
    try:
        while True:
            msg = await websocket.receive_json()
            msg_type = msg.get("type", "utterance")

            if msg_type == "utterance":
                with SessionLocal() as db:
                    res = await grilling_agent.handle_live_utterance(
                        db=db,
                        session_id=session_id,
                        speaker=msg.get("speaker", "Заказчик"),
                        text=msg.get("text", ""),
                        timestamp=msg.get("timestamp", ""),
                    )
                await websocket.send_json({"type": "cue_update", **res})

            elif msg_type == "run_demo_call":
                with SessionLocal() as db:
                    script = await demo_simulator.trigger_demo_scenario(db, "live_call_script")
                for utt in script["utterances"]:
                    with SessionLocal() as db:
                        res = await grilling_agent.handle_live_utterance(
                            db=db,
                            session_id=session_id,
                            speaker=utt["speaker"],
                            text=utt["text"],
                            timestamp=utt["timestamp"],
                        )
                    await websocket.send_json(
                        {"type": "demo_utterance", "utterance": utt, **res}
                    )
                    await asyncio.sleep(1.2)
                await websocket.send_json({"type": "demo_call_done"})
    except WebSocketDisconnect:
        pass
