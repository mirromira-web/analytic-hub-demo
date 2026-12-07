from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import CalendarEvent
from .base import CalendarProvider

DEFAULT_PARTICIPANTS = [
    "Анна Волкова (PO)",
    "Дмитрий Соколов (Архитектор)",
    "Игорь Морозов (ИБ)",
    "Елена Ким (Техлид SSO)",
    "Аналитик",
]


def seed_calendar_events(db: Session, project_id: int) -> None:
    existing = db.scalar(select(CalendarEvent.id))
    if existing is not None:
        return

    base_day = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    # Seed busy windows across days 1..3 so common free slots stand out naturally
    busy_blocks = [
        ("Анна Волкова (PO)", "Утренний синк продукта", 0, 10, 11),
        ("Дмитрий Соколов (Архитектор)", "Архитектурный комитет", 0, 10, 12),
        ("Игорь Морозов (ИБ)", "Ревью инцидентов ИБ", 0, 14, 15),
        ("Елена Ким (Техлид SSO)", "Релиз SSO v1.4", 0, 15, 16),
        ("Аналитик", "Планирование спринта", 0, 11, 12),
        ("Анна Волкова (PO)", "Демо заказчику", 1, 12, 13),
        ("Дмитрий Соколов (Архитектор)", "Собеседование", 1, 15, 16),
        ("Игорь Морозов (ИБ)", "Аудит PCI DSS", 1, 11, 12),
        ("Аналитик", "Разбор бэклога", 2, 10, 11),
    ]

    for person, title, day_offset, start_h, end_h in busy_blocks:
        start_dt = base_day + timedelta(days=day_offset, hours=start_h)
        end_dt = base_day + timedelta(days=day_offset, hours=end_h)
        db.add(
            CalendarEvent(
                project_id=project_id,
                participant_name=person,
                title=title,
                start_iso=start_dt.isoformat(),
                end_iso=end_dt.isoformat(),
                is_booked_by_agent=False,
            )
        )
    db.commit()


def _normalize_participant_name(name: str, known_names: list[str]) -> str:
    low = name.strip().lower()
    for kn in known_names:
        if low in kn.lower() or kn.lower().split("(")[0].strip() in low:
            return kn
    return name.strip()


class MockCalendarProvider(CalendarProvider):
    def find_common_slots(
        self,
        db: Session,
        participants: list[str],
        duration_minutes: int = 45,
        days_ahead: int = 5,
    ) -> list[dict[str, Any]]:
        all_events = db.scalars(select(CalendarEvent)).all()
        known = list({e.participant_name for e in all_events} | set(DEFAULT_PARTICIPANTS))
        target_people = [_normalize_participant_name(p, known) for p in participants if p.strip()]
        if "Аналитик" not in target_people:
            target_people.append("Аналитик")
        target_people = list(dict.fromkeys(target_people))

        busy_by_person: dict[str, list[tuple[datetime, datetime]]] = {p: [] for p in target_people}
        for ev in all_events:
            if ev.participant_name in busy_by_person:
                s = datetime.fromisoformat(ev.start_iso)
                e = datetime.fromisoformat(ev.end_iso)
                busy_by_person[ev.participant_name].append((s, e))

        now_day = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        candidates: list[dict[str, Any]] = []

        for d in range(days_ahead):
            day = now_day + timedelta(days=d)
            if day.weekday() >= 5:  # skip Sat/Sun
                continue
            for hour in (10, 11, 12, 14, 15, 16, 17):
                slot_start = day.replace(hour=hour, minute=0)
                slot_end = slot_start + timedelta(minutes=duration_minutes)
                conflicts = []
                for person, windows in busy_by_person.items():
                    for b_start, b_end in windows:
                        if slot_start < b_end and slot_end > b_start:
                            conflicts.append(person)
                            break
                if not conflicts:
                    label = slot_start.strftime("%d.%m %H:%M") + "–" + slot_end.strftime("%H:%M UTC")
                    candidates.append(
                        {
                            "slot_id": f"slot_{d}_{hour}",
                            "start_iso": slot_start.isoformat(),
                            "end_iso": slot_end.isoformat(),
                            "label": label,
                            "score": 100 - d * 10 - abs(hour - 13),
                            "participants_free": target_people,
                        }
                    )
                if len(candidates) >= 8:
                    break
            if len(candidates) >= 8:
                break

        candidates.sort(key=lambda x: x["score"], reverse=True)
        return candidates[:3]

    def book_meeting(
        self,
        db: Session,
        project_id: int,
        title: str,
        agenda: str,
        participants: list[str],
        start_iso: str,
        end_iso: str,
    ) -> list[CalendarEvent]:
        all_events = db.scalars(select(CalendarEvent)).all()
        known = list({e.participant_name for e in all_events} | set(DEFAULT_PARTICIPANTS))
        normalized = list(dict.fromkeys([_normalize_participant_name(p, known) for p in participants if p.strip()]))
        if "Аналитик" not in normalized:
            normalized.append("Аналитик")

        created: list[CalendarEvent] = []
        for person in normalized:
            ev = CalendarEvent(
                project_id=project_id,
                participant_name=person,
                title=title,
                agenda=agenda,
                start_iso=start_iso,
                end_iso=end_iso,
                is_booked_by_agent=True,
            )
            db.add(ev)
            created.append(ev)
        db.commit()
        return created


calendar_provider = MockCalendarProvider()
