from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..agents import ui_agent
from ..database import get_db
from ..schemas import UIChatRequest

router = APIRouter(prefix="/api/ui-config", tags=["ui-config"])


@router.get("")
def get_ui_config(db: Session = Depends(get_db)):
    return ui_agent.get_active_ui_config(db)


@router.post("/chat")
async def chat_update_ui(payload: UIChatRequest, db: Session = Depends(get_db)):
    return await ui_agent.apply_chat_ui_request(db, payload.message)


@router.get("/history")
def get_ui_history(db: Session = Depends(get_db)):
    return ui_agent.list_ui_history(db)


@router.post("/rollback/{version_id}")
def rollback_ui(version_id: int, db: Session = Depends(get_db)):
    try:
        return ui_agent.rollback_ui_version(db, version_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/reset")
def reset_ui(db: Session = Depends(get_db)):
    return ui_agent.reset_ui_config(db)
