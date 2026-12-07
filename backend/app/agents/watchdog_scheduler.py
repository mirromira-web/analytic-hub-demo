from __future__ import annotations

import asyncio
from typing import Optional

from ..config import settings
from ..database import SessionLocal
from .watchdog_agent import run_all_checks


class WatchdogScheduler:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()

    def start(self) -> None:
        if self._task is not None:
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task is None:
            return
        self._stop_event.set()
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        self._task = None

    async def _loop(self) -> None:
        interval = max(15, settings.watchdog_poll_seconds)
        while not self._stop_event.is_set():
            try:
                await asyncio.sleep(interval)
                with SessionLocal() as db:
                    await run_all_checks(db)
            except asyncio.CancelledError:
                break
            except Exception:
                pass


watchdog_scheduler = WatchdogScheduler()
