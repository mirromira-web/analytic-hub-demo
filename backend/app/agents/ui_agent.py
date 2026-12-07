from __future__ import annotations

import json
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..llm.client import llm_client
from ..models import UIConfigVersion
from ..schemas import CustomWidgetConfig, WorkspaceUIConfig

DEFAULT_UI_CONFIG = WorkspaceUIConfig()


def get_active_ui_record(db: Session) -> UIConfigVersion:
    rec = db.scalar(select(UIConfigVersion).where(UIConfigVersion.is_active.is_(True)).order_by(UIConfigVersion.version.desc()))
    if rec:
        return rec
    rec = UIConfigVersion(
        version=1,
        prompt="Системный профиль по умолчанию",
        explanation="Светлая тема Analytic HUB по умолчанию (#F8F9FB / #FFFFFF / #2563EB).",
        config_json=DEFAULT_UI_CONFIG.model_dump_json(),
        is_active=True,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


def get_active_ui_config(db: Session) -> dict[str, Any]:
    rec = get_active_ui_record(db)
    return {
        "version_id": rec.id,
        "version": rec.version,
        "prompt": rec.prompt,
        "explanation": rec.explanation,
        "config": json.loads(rec.config_json),
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
    }


def _apply_rule_based_ui_patch(current: WorkspaceUIConfig, message: str) -> tuple[WorkspaceUIConfig, list[str]]:
    cfg = current.model_copy(deep=True)
    low = message.lower()
    changes: list[str] = []

    # Theme preset
    if any(w in low for w in ("светл", "light", "бел", "дневн")):
        cfg.theme.preset = "light"
        changes.append("Включена светлая тема")
    elif any(w in low for w in ("полноч", "midnight", "глубок", "сине-чёрн", "сине-черн")):
        cfg.theme.preset = "midnight"
        changes.append("Включена тема Midnight")
    elif any(w in low for w in ("песоч", "sand", "тепл", "тёпл", "бумаж")):
        cfg.theme.preset = "sand"
        changes.append("Включена тёплая тема Sand")
    elif any(w in low for w in ("контраст", "high-contrast", "контрастн")):
        cfg.theme.preset = "high-contrast"
        changes.append("Включена высококонтрастная тема")
    elif any(w in low for w in ("тёмн", "темн", "dark", "ночн")):
        cfg.theme.preset = "dark"
        changes.append("Включена тёмная тема")

    # Accent colors
    color_map = {
        ("изумруд", "зелен", "зелён", "emerald", "green"): ("#10b981", "изумрудный акцент"),
        ("синий", "голуб", "blue", "sky"): ("#2563EB", "синий акцент"),
        ("фиолет", "пурпур", "indigo", "purple", "violet"): ("#4F46E5", "индиго-фиолетовый акцент"),
        ("оранж", "янтар", "amber", "orange"): ("#EA580C", "оранжевый акцент"),
        ("красн", "розов", "rose", "red", "crimson"): ("#DC2626", "красный акцент"),
        ("бирюз", "циан", "cyan", "teal"): ("#0891B2", "бирюзовый акцент"),
    }
    hex_match = re.search(r"#[0-9a-fA-F]{6}", message)
    if hex_match:
        cfg.theme.accent_color = hex_match.group(0)
        changes.append(f"Установлен акцент {cfg.theme.accent_color}")
    else:
        for keys, (hex_col, desc) in color_map.items():
            if any(k in low for k in keys):
                cfg.theme.accent_color = hex_col
                changes.append(f"Установлен {desc}")
                break

    # Density & font scale & radius
    if any(w in low for w in ("компакт", "плотно", "плотнее", "compact")):
        cfg.theme.density = "compact"
        changes.append("Включена компактная плотность")
    elif any(w in low for w in ("простор", "воздух", "spacious", "свободн")):
        cfg.theme.density = "spacious"
        changes.append("Включена просторная плотность")

    if any(w in low for w in ("крупн", "увеличь шрифт", "больше шрифт")):
        cfg.theme.font_scale = "lg"
        changes.append("Увеличен размер шрифта")
    elif any(w in low for w in ("мелк", "уменьши шрифт", "меньше шрифт")):
        cfg.theme.font_scale = "sm"
        changes.append("Уменьшен размер шрифта")

    if any(w in low for w in ("остр", "квадрат", "sharp")):
        cfg.theme.border_radius = "sharp"
        changes.append("Установлены строгие прямоугольные углы")

    # Sidebar & Simulator visibility
    if any(w in low for w in ("сверни сайдбар", "сверни меню", "скрой меню", "collapse sidebar")):
        cfg.layout.sidebar_collapsed = True
        changes.append("Сайдбар свёрнут")
    elif any(w in low for w in ("разверни сайдбар", "покажи меню", "expand sidebar")):
        cfg.layout.sidebar_collapsed = False
        changes.append("Сайдбар развёрнут")

    if any(w in low for w in ("скрой симулятор", "убери симулятор", "без симулятора", "hide simulator")):
        cfg.layout.show_simulator_panel = False
        changes.append("Скрыта панель демо-симулятора")
    elif any(w in low for w in ("покажи симулятор", "верни симулятор", "show simulator")):
        cfg.layout.show_simulator_panel = True
        changes.append("Показана панель демо-симулятора")

    if any(w in low for w in ("предложения наверх", "proposals first", "фокус на аппрувах")):
        cfg.layout.command_layout = "proposals_first"
        changes.append("Очередь предложений поднята наверх")
    elif any(w in low for w in ("в столбик", "вертикально", "stacked")):
        cfg.layout.command_layout = "stacked"
        changes.append("Включена вертикальная раскладка")

    # Navigation reordering / hiding / renaming
    nav_by_id = {item.id: item for item in cfg.navigation}
    if "watchdog наверх" in low or "подними watchdog" in low or "watchdog первым" in low:
        nav_by_id["watchdog"].order = -1
        for idx, it in enumerate(sorted(cfg.navigation, key=lambda x: x.order)):
            it.order = idx
        changes.append("Вкладка Watchdog перенесена в начало меню")
    if "документац" in low and ("наверх" in low or "перв" in low):
        nav_by_id["docs"].order = -1
        for idx, it in enumerate(sorted(cfg.navigation, key=lambda x: x.order)):
            it.order = idx
        changes.append("Вкладка Документация перенесена наверх")
    if "скрой гриллинг" in low or "убери гриллинг" in low:
        nav_by_id["grilling"].visible = False
        changes.append("Скрыта вкладка Гриллинг")
    if "верни гриллинг" in low or "покажи гриллинг" in low:
        nav_by_id["grilling"].visible = True
        changes.append("Возвращена вкладка Гриллинг")

    # Custom widgets
    if any(w in low for w in ("удали виджет", "очисти виджет", "убери виджет")):
        cfg.custom_widgets = []
        changes.append("Пользовательские виджеты очищены")
    else:
        existing_ids = {w.id for w in cfg.custom_widgets}
        if any(w in low for w in ("риск", "risk")) and ("виджет" in low or "карточк" in low or "добавь" in low or "выведи" in low):
            if "w_risks" not in existing_ids:
                cfg.custom_widgets.append(
                    CustomWidgetConfig(
                        id="w_risks",
                        title="Открытые риски проекта",
                        widget_type="ontology_list",
                        placement="dashboard_grid",
                        filter_entity_type="Risk",
                        limit=5,
                    )
                )
                changes.append("Добавлен виджет открытых рисков")
        if "confluence" in low or "конф" in low or "страниц" in low:
            if ("виджет" in low or "карточк" in low or "добавь" in low or "выведи" in low) and "w_conf" not in existing_ids:
                cfg.custom_widgets.append(
                    CustomWidgetConfig(
                        id="w_conf",
                        title="Страницы Confluence",
                        widget_type="confluence_pages",
                        placement="dashboard_grid",
                        limit=5,
                    )
                )
                changes.append("Добавлен виджет страниц Confluence")
        if ("метрик" in low or "kpi" in low or "сводк" in low or "статистик" in low) and "w_kpi" not in existing_ids:
            cfg.custom_widgets.append(
                CustomWidgetConfig(
                    id="w_kpi",
                    title="Пульс аналитика",
                    widget_type="kpi_counter",
                    placement="top_bar",
                )
            )
            changes.append("Добавлена KPI-панель в шапку")

    if not changes:
        # Fallback: add a helpful custom note widget or toggle compact
        cfg.custom_widgets.append(
            CustomWidgetConfig(
                id=f"w_note_{len(cfg.custom_widgets)+1}",
                title="Персональная заметка аналитика",
                widget_type="custom_markdown",
                placement="dashboard_grid",
                markdown_content=f"Настроено по запросу: *{message}*",
            )
        )
        changes.append("Добавлена персональная карточка по запросу")

    return cfg, changes


async def apply_chat_ui_request(db: Session, message: str) -> dict[str, Any]:
    low = message.strip().lower()
    if any(k in low for k in ("сброс", "по умолчанию", "default", "reset")):
        return reset_ui_config(db, prompt=message)

    current_rec = get_active_ui_record(db)
    current_cfg = WorkspaceUIConfig.model_validate_json(current_rec.config_json)

    def _fallback() -> dict[str, Any]:
        new_cfg, changes = _apply_rule_based_ui_patch(current_cfg, message)
        return {
            "config": new_cfg.model_dump(),
            "explanation": "; ".join(changes),
        }

    result = await llm_client.complete_json(
        system_prompt=(
            "Ты ИИ-дизайнер интерфейса Analytic HUB. Преобразуй запрос пользователя в обновление JSON-конфигурации "
            "WorkspaceUIConfig (theme: preset dark|light|midnight|sand|high-contrast, accent_color hex, density compact|comfortable|spacious, "
            "font_scale sm|md|lg, border_radius sharp|rounded|pill; layout; navigation; custom_widgets). "
            "Верни строго JSON {\"config\": <полный WorkspaceUIConfig>, \"explanation\": str}."
        ),
        user_prompt=f"Текущий конфиг:\n{current_cfg.model_dump_json()}\n\nЗапрос пользователя: {message}",
        fallback_fn=_fallback,
    )

    validated = WorkspaceUIConfig.model_validate(result["config"])
    explanation = result.get("explanation") or "Интерфейс обновлён по запросу"

    current_rec.is_active = False
    next_ver = current_rec.version + 1
    new_rec = UIConfigVersion(
        version=next_ver,
        prompt=message,
        explanation=explanation,
        config_json=validated.model_dump_json(),
        is_active=True,
    )
    db.add(new_rec)
    db.commit()
    db.refresh(new_rec)

    return {
        "version_id": new_rec.id,
        "version": new_rec.version,
        "prompt": new_rec.prompt,
        "explanation": new_rec.explanation,
        "config": validated.model_dump(),
        "created_at": new_rec.created_at.isoformat() if new_rec.created_at else None,
    }


def list_ui_history(db: Session) -> list[dict[str, Any]]:
    rows = db.scalars(select(UIConfigVersion).order_by(UIConfigVersion.version.desc())).all()
    return [
        {
            "version_id": r.id,
            "version": r.version,
            "prompt": r.prompt,
            "explanation": r.explanation,
            "is_active": r.is_active,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


def rollback_ui_version(db: Session, version_id: int) -> dict[str, Any]:
    target = db.get(UIConfigVersion, version_id)
    if not target:
        raise ValueError("UI config version not found")
    for row in db.scalars(select(UIConfigVersion).where(UIConfigVersion.is_active.is_(True))).all():
        row.is_active = False
    target.is_active = True
    db.commit()
    db.refresh(target)
    return {
        "version_id": target.id,
        "version": target.version,
        "prompt": target.prompt,
        "explanation": f"Откат к версии v{target.version}: {target.explanation}",
        "config": json.loads(target.config_json),
        "created_at": target.created_at.isoformat() if target.created_at else None,
    }


def reset_ui_config(db: Session, prompt: str = "Сброс интерфейса") -> dict[str, Any]:
    current = get_active_ui_record(db)
    current.is_active = False
    rec = UIConfigVersion(
        version=current.version + 1,
        prompt=prompt,
        explanation="Восстановлен интерфейс по умолчанию",
        config_json=DEFAULT_UI_CONFIG.model_dump_json(),
        is_active=True,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {
        "version_id": rec.id,
        "version": rec.version,
        "prompt": rec.prompt,
        "explanation": rec.explanation,
        "config": DEFAULT_UI_CONFIG.model_dump(),
        "created_at": rec.created_at.isoformat() if rec.created_at else None,
    }
