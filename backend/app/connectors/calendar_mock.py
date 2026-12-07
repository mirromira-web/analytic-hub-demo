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
        total_people = max(1, len(target_people))

        for d in range(days_ahead):
            day = now_day + timedelta(days=d)
            if day.weekday() >= 5:  # skip Sat/Sun
                continue
            for hour in (10, 11, 12, 14, 15, 16, 17):
                slot_start = day.replace(hour=hour, minute=0)
                slot_end = slot_start + timedelta(minutes=duration_minutes)
                slot_mid = slot_start + timedelta(minutes=duration_minutes / 2)

                availability: list[dict[str, str]] = []
                participants_free: list[str] = []
                score_units = 0.0
                first_half_busy = 0
                second_half_busy = 0

                for person in target_people:
                    windows = busy_by_person.get(person, [])
                    busy_h1 = any(slot_mid > b_start and slot_start < b_end for b_start, b_end in windows)
                    busy_h2 = any(slot_end > b_start and slot_mid < b_end for b_start, b_end in windows)
                    short_name = person.split("(")[0].strip()

                    if not busy_h1 and not busy_h2:
                        availability.append(
                            {
                                "name": short_name,
                                "state": "free",
                                "text": "Свободен полностью",
                            }
                        )
                        participants_free.append(person)
                        score_units += 1.0
                    elif not busy_h1 and busy_h2:
                        first_end_lbl = slot_mid.strftime("%H:%M")
                        start_lbl = slot_start.strftime("%H:%M")
                        availability.append(
                            {
                                "name": short_name,
                                "state": "partial",
                                "text": f"Только 1-я половина ({start_lbl}–{first_end_lbl})",
                            }
                        )
                        score_units += 0.5
                        second_half_busy += 1
                    elif busy_h1 and not busy_h2:
                        mid_lbl = slot_mid.strftime("%H:%M")
                        end_lbl = slot_end.strftime("%H:%M")
                        availability.append(
                            {
                                "name": short_name,
                                "state": "partial",
                                "text": f"Только 2-я половина ({mid_lbl}–{end_lbl})",
                            }
                        )
                        score_units += 0.5
                        first_half_busy += 1
                    else:
                        availability.append(
                            {
                                "name": short_name,
                                "state": "busy",
                                "text": "Занят всю встречу",
                            }
                        )
                        first_half_busy += 1
                        second_half_busy += 1

                h1_state = "free" if first_half_busy == 0 else ("busy" if first_half_busy == total_people else "partial")
                h2_state = "free" if second_half_busy == 0 else ("busy" if second_half_busy == total_people else "partial")

                if score_units >= total_people:
                    slot_status = "full"
                    badge = f"Все свободны ({total_people}/{total_people})"
                elif score_units >= max(1.0, total_people - 0.5):
                    slot_status = "partial"
                    score_txt = f"{score_units:.1f}".rstrip("0").rstrip(".")
                    badge = f"Частично ({score_txt}/{total_people})"
                else:
                    slot_status = "conflict"
                    score_txt = f"{score_units:.1f}".rstrip("0").rstrip(".")
                    badge = f"Есть занятые ({score_txt}/{total_people})"

                label = slot_start.strftime("%d.%m %H:%M") + "–" + slot_end.strftime("%H:%M UTC")
                candidates.append(
                    {
                        "slot_id": f"slot_{d}_{hour}",
                        "start_iso": slot_start.isoformat(),
                        "end_iso": slot_end.isoformat(),
                        "label": label,
                        "status": slot_status,
                        "badge": badge,
                        "halves": [h1_state, h2_state],
                        "availability": availability,
                        "score": score_units * 100 - d * 10 - abs(hour - 13),
                        "participants_free": participants_free,
                    }
                )

        full_slots = sorted([c for c in candidates if c["status"] == "full"], key=lambda x: x["score"], reverse=True)
        partial_slots = sorted([c for c in candidates if c["status"] == "partial"], key=lambda x: x["score"], reverse=True)
        conflict_slots = sorted([c for c in candidates if c["status"] == "conflict"], key=lambda x: x["score"], reverse=True)

        picked: list[dict[str, Any]] = []
        if full_slots:
            picked.append(full_slots[0])
        if partial_slots:
            picked.append(partial_slots[0])
        elif len(full_slots) > 1:
            picked.append(full_slots[1])
        if conflict_slots:
            picked.append(conflict_slots[0])

        for pool in (full_slots, partial_slots, conflict_slots):
            for c in pool:
                if len(picked) >= 3:
                    break
                if c not in picked:
                    picked.append(c)

        return picked[:3]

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
