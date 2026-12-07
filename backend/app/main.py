from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from .agents.event_bus import event_bus
from .agents.watchdog_scheduler import watchdog_scheduler
from .config import settings
from .connectors import demo_simulator
from .connectors.confluence_connector import confluence_connector
from .connectors.openmetadata_connector import openmetadata_connector
from .database import SessionLocal, init_db
from .llm.client import llm_client
from .routers import annotations, diagrams, documents, events, grilling, ontology, projects, proposals, ui_config, watchdog


async def _bootstrap_external_webhooks() -> None:
    base = settings.backend_public_url.rstrip("/")
    try:
        await confluence_connector.register_webhook(f"{base}/api/watchdog/confluence-webhook")
    except Exception:
        pass
    try:
        await openmetadata_connector.register_subscription(
            name="analytic-hub-watchdog",
            endpoint_url=f"{base}/api/watchdog/openmetadata-webhook",
        )
    except Exception:
        pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    with SessionLocal() as db:
        demo_simulator.seed_demo_workspace(db)
    asyncio.create_task(_bootstrap_external_webhooks())
    watchdog_scheduler.start()
    try:
        yield
    finally:
        await watchdog_scheduler.stop()


app = FastAPI(
    title="Analytic HUB — Единое окно аналитика",
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects.router)
app.include_router(events.router)
app.include_router(proposals.router)
app.include_router(ontology.router)
app.include_router(documents.router)
app.include_router(grilling.router)
app.include_router(watchdog.router)
app.include_router(diagrams.router)
app.include_router(annotations.router)
app.include_router(ui_config.router)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "analytic-hub-backend",
        "llm_provider": llm_client.effective_provider,
        "openmetadata_base_url": settings.openmetadata_base_url,
        "confluence_base_url": settings.confluence_base_url,
    }


@app.websocket("/ws/notifications")
async def notifications_ws(websocket: WebSocket):
    await websocket.accept()
    event_bus.register_ws(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        event_bus.unregister_ws(websocket)
