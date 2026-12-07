from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any
from sqlalchemy.orm import Session


class BaseIngestionConnector(ABC):
    @abstractmethod
    async def fetch_events(self, **kwargs: Any) -> list[dict[str, Any]]:
        raise NotImplementedError


class CalendarProvider(ABC):
    @abstractmethod
    def find_common_slots(
        self,
        db: Session,
        participants: list[str],
        duration_minutes: int = 45,
        days_ahead: int = 5,
    ) -> list[dict[str, Any]]:
        raise NotImplementedError

    @abstractmethod
    def book_meeting(
        self,
        db: Session,
        project_id: int,
        title: str,
        agenda: str,
        participants: list[str],
        start_iso: str,
        end_iso: str,
    ) -> list[Any]:
        raise NotImplementedError
