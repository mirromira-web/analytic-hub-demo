from __future__ import annotations

import asyncio
from typing import Any, Callable, Coroutine
from fastapi import WebSocket


class EventBus:
    def __init__(self) -> None:
        self._subscribers: dict[str, list[Callable[[dict[str, Any]], Coroutine[Any, Any, None]]]] = {}
        self._ws_clients: set[WebSocket] = set()

    def subscribe(self, topic: str, handler: Callable[[dict[str, Any]], Coroutine[Any, Any, None]]) -> None:
        self._subscribers.setdefault(topic, []).append(handler)

    async def publish(self, topic: str, payload: dict[str, Any]) -> None:
        for handler in self._subscribers.get(topic, []):
            try:
                await handler(payload)
            except Exception:
                pass

    def register_ws(self, ws: WebSocket) -> None:
        self._ws_clients.add(ws)

    def unregister_ws(self, ws: WebSocket) -> None:
        self._ws_clients.discard(ws)

    async def broadcast_ws(self, event_type: str, payload: dict[str, Any]) -> None:
        if not self._ws_clients:
            return
        dead: list[WebSocket] = []
        message = {"type": event_type, "payload": payload}
        for ws in list(self._ws_clients):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._ws_clients.discard(ws)

    def schedule_ws_broadcast(self, event_type: str, payload: dict[str, Any]) -> None:
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(self.broadcast_ws(event_type, payload))
        except RuntimeError:
            pass


event_bus = EventBus()
