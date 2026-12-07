from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import intake_agent, ui_agent, watchdog_agent
from ..config import settings
from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..models import (
    ActionProposal,
    Document,
    IncomingEvent,
    Project,
    ProjectDiagram,
    WatchedDependency,
)
from ..semantic import rag_service
from .calendar_mock import seed_calendar_events
from .confluence_connector import ConfluenceConnector
from .seed_templates import INITIAL_DIAGRAMS


def _seed_documents_and_diagrams(db: Session, projects_by_code: dict[str, Project], event_id_by_key: dict[str, int]) -> None:
    conf_prefix = "" if settings.public_relative_links else "http://127.0.0.1:8090"

    def _ev_id(key: str) -> Optional[int]:
        return event_id_by_key.get(key)

    docs_spec: list[dict[str, Any]] = [
        # --- PAY-2026 (7 pages across 3 folders) ---
        {
            "project": "PAY-2026",
            "folder_name": "Архитектура и требования (FRD)",
            "sort_order": 1,
            "doc_type": "FRD",
            "title": "1. Общее описание и SLA",
            "confluence_space_key": "PAY",
            "confluence_page_id": "1",
            "status": "published",
            "is_diagram_default": False,
            # Keep 99.5% and payments:card_token_v1 in baseline content_md for E2E auto-patch tests!
            "content_md": (
                "## 1.1. Назначение сервиса\n"
                "Единый платёжный шлюз 2.0 обеспечивает маршрутизацию карточных операций, токенизацию и проведение 3DS-аутентификации для всех клиентских каналов.\n\n"
                "## 1.2. Надёжность и целевой SLA\n"
                "Целевой уровень доступности сервиса токенизации составляет 99.5% по итогам календарного месяца. "
                "Деградация внешнего шлюза не должна приводить к потере идемпотентности. "
                "Авторизация выполняется через SSO-платформу AUTH-CORE по OAuth2 scope payments:card_token_v1."
            ),
            "blocks": [
                {
                    "id": "b_pay_sla_1",
                    "heading": "1.1. Назначение сервиса",
                    "type": "plain",
                    "text": "Единый платёжный шлюз 2.0 обеспечивает маршрутизацию карточных операций, токенизацию и проведение 3DS-аутентификации для всех клиентских каналов.",
                },
                {
                    "id": "b_pay_sla_2",
                    "heading": "1.2. Надёжность и целевой SLA",
                    "type": "suggest",
                    "prefix": "Целевой уровень доступности сервиса токенизации составляет ",
                    "delText": "99.5% по итогам календарного месяца.",
                    "insText": "99.9% с активным резервированием 3DS-узлов (максимальный таймаут 1800 мс).",
                    "suffix": " Деградация внешнего шлюза не должна приводить к потере идемпотентности.",
                    "sourceLabel": "из письма И. Морозова",
                    "sourceEventId": _ev_id("e1"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "PAY-2026",
            "folder_name": "Архитектура и требования (FRD)",
            "sort_order": 2,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "2. Интеграция с AUTH-CORE",
            "confluence_space_key": "PAY",
            "confluence_page_id": "2",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## 2.1. Скоупы авторизации\nАвторизация запросов шлюза выполняется по токену со скоупом payments:card_token_v1 (JWT 15m). Проверка подписи кэшируется через JWKS.",
            "blocks": [
                {
                    "id": "b_pay_auth_1",
                    "heading": "2.1. Скоупы авторизации",
                    "type": "suggest",
                    "prefix": "Авторизация запросов шлюза выполняется по токену со скоупом ",
                    "delText": "payments:card_token_v1 (JWT 15m).",
                    "insText": "payments:card_token_v2 (opaque + client_attestation).",
                    "suffix": " Проверка подписи кэшируется через JWKS.",
                    "sourceLabel": "из Watchdog AUTH-CORE",
                    "sourceEventId": _ev_id("e3"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "PAY-2026",
            "folder_name": "Архитектура и требования (FRD)",
            "sort_order": 3,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "3. Схема 3DS и fallback-сценарии",
            "confluence_space_key": "PAY",
            "confluence_page_id": "3",
            "status": "published",
            "is_diagram_default": True,
            "content_md": "## 3.1. Поведение при таймауте 3DS-провайдера\nЕсли оба 3DS-узла не ответили за 1800 мс: поведение не регламентировано (ожидание таймаута TCP).",
            "blocks": [
                {
                    "id": "b_pay_3ds_1",
                    "heading": "3.1. Поведение при таймауте 3DS-провайдера",
                    "type": "suggest",
                    "prefix": "Если оба 3DS-узла не ответили за 1800 мс: ",
                    "delText": "поведение не регламентировано (ожидание таймаута TCP).",
                    "insText": "выполняем 1 автоматический retry через резервный узел (900 мс), при повторном сбое отменяем авторизацию с кодом 504_3DS_TIMEOUT без списания средств.",
                    "suffix": "",
                    "sourceLabel": "из утреннего синка",
                    "sourceEventId": _ev_id("e2"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "PAY-2026",
            "folder_name": "API-контракты",
            "sort_order": 4,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "POST /v1/payments/tokenize",
            "confluence_space_key": "PAY",
            "confluence_page_id": "4",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Заголовки запроса\nДля вызовов токенизации передаётся только Authorization: Bearer <jwt_v1>.",
            "blocks": [
                {
                    "id": "b_pay_tok_1",
                    "heading": "Заголовки запроса",
                    "type": "suggest",
                    "prefix": "Для вызовов токенизации ",
                    "delText": "передаётся только Authorization: Bearer <jwt_v1>.",
                    "insText": "обязательны Authorization: Bearer <card_token_v2> и X-Client-Attestation (контракт AUTH-CORE v4).",
                    "suffix": "",
                    "sourceLabel": "из Watchdog AUTH-CORE",
                    "sourceEventId": _ev_id("e3"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "PAY-2026",
            "folder_name": "API-контракты",
            "sort_order": 5,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Коды ошибок и идемпотентность",
            "confluence_space_key": "PAY",
            "confluence_page_id": "5",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Ключ идемпотентности\nВсе мутирующие запросы обязаны передавать Idempotency-Key (UUIDv4), TTL хранения состояния в Redis — 24 часа.",
            "blocks": [
                {
                    "id": "b_pay_err_1",
                    "heading": "Ключ идемпотентности",
                    "type": "plain",
                    "text": "Все мутирующие запросы обязаны передавать Idempotency-Key (UUIDv4), TTL хранения состояния в Redis — 24 часа.",
                },
            ],
        },
        {
            "project": "PAY-2026",
            "folder_name": "ИБ и эксплуатация",
            "sort_order": 6,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Ротация ключей 3DS и PCI-DSS",
            "confluence_space_key": "PAY",
            "confluence_page_id": "6",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Регламент и риск SEC-3DS\nКонтроль ИБ по 3DS-ключу: плановая ручная смена ключей раз в полгода.",
            "blocks": [
                {
                    "id": "b_pay_keys_1",
                    "heading": "Регламент и риск SEC-3DS",
                    "type": "suggest",
                    "prefix": "Контроль ИБ по 3DS-ключу: ",
                    "delText": "плановая ручная смена ключей раз в полгода.",
                    "insText": "зафиксирован риск SEC-3DS (Compliance.PCI-DSS); требуется согласованная схема автоматической ротации ключей под SLA 99.9%.",
                    "suffix": "",
                    "sourceLabel": "из письма И. Морозова",
                    "sourceEventId": _ev_id("e1"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "PAY-2026",
            "folder_name": "ИБ и эксплуатация",
            "sort_order": 7,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Матрица ролей и доступов",
            "confluence_space_key": "PAY",
            "confluence_page_id": "7",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Роли эксплуатации\nДоступ к продакшн-ключам 3DS ограничен ролью sec-crypto-admin с подтверждением через Vault.",
            "blocks": [
                {
                    "id": "b_pay_rbac_1",
                    "heading": "Роли эксплуатации",
                    "type": "plain",
                    "text": "Доступ к продакшн-ключам 3DS ограничен ролью sec-crypto-admin с подтверждением через Vault.",
                },
            ],
        },
        # --- AUTH-CORE (4 pages across 2 folders) ---
        {
            "project": "AUTH-CORE",
            "folder_name": "Регламенты и решения",
            "sort_order": 1,
            "doc_type": "PROTOCOL",
            "title": "Decision Log · Ротация ключей JWKS",
            "confluence_space_key": "AUTH",
            "confluence_page_id": "8",
            "status": "draft",
            "is_diagram_default": True,
            "content_md": "## 1. Принятое решение\nРегламент ротации: ручное обновление ключей раз в квартал.\n\n## 2. План внедрения\nВключение автоматической ротации запланировано на релиз 2.4 после обновления потребителя PAY-2026.",
            "blocks": [
                {
                    "id": "b_auth_jwks_1",
                    "heading": "1. Принятое решение",
                    "type": "suggest",
                    "prefix": "Регламент ротации: ",
                    "delText": "ручное обновление ключей раз в квартал.",
                    "insText": "автоматическая ротация ключей подписи JWKS каждые 24 часа с grace-периодом 2 часа для предыдущего kid.",
                    "suffix": "",
                    "sourceLabel": "из созвона ИБ",
                    "sourceEventId": _ev_id("e5"),
                    "decision": None,
                },
                {
                    "id": "b_auth_jwks_2",
                    "heading": "2. План внедрения",
                    "type": "plain",
                    "text": "Включение автоматической ротации запланировано на релиз 2.4 после обновления потребителя PAY-2026.",
                },
            ],
        },
        {
            "project": "AUTH-CORE",
            "folder_name": "Регламенты и решения",
            "sort_order": 2,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "OIDC Discovery и кэширование",
            "confluence_space_key": "AUTH",
            "confluence_page_id": "9",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Эндпоинт .well-known\nАдрес JWKS публикуется в .well-known/openid-configuration, кэширование на клиентах управляется заголовком Cache-Control.",
            "blocks": [
                {
                    "id": "b_auth_oidc_1",
                    "heading": "Эндпоинт .well-known",
                    "type": "plain",
                    "text": "Адрес JWKS публикуется в .well-known/openid-configuration, кэширование на клиентах управляется заголовком Cache-Control.",
                },
            ],
        },
        {
            "project": "AUTH-CORE",
            "folder_name": "Спецификации API",
            "sort_order": 3,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "POST /oauth/token (v3 → v4)",
            "confluence_space_key": "AUTH",
            "confluence_page_id": "10",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Изменение схемы запроса (Breaking)\nПараметры выпуска токена: скоуп payments:card_token_v1 без аттестации клиента.",
            "blocks": [
                {
                    "id": "b_auth_tok_1",
                    "heading": "Изменение схемы запроса (Breaking)",
                    "type": "suggest",
                    "prefix": "Параметры выпуска токена: ",
                    "delText": "скоуп payments:card_token_v1 без аттестации клиента.",
                    "insText": "обязательное поле client_attestation и скоуп payments:card_token_v2; поддержка v1 отключается через 14 дней (HTTP 403).",
                    "suffix": "",
                    "sourceLabel": "из Watchdog OpenMetadata",
                    "sourceEventId": _ev_id("e4"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "AUTH-CORE",
            "folder_name": "Спецификации API",
            "sort_order": 4,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Коды ошибок OAuth2 (401/403)",
            "confluence_space_key": "AUTH",
            "confluence_page_id": "11",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Формат ответа об ошибке\nОшибки авторизации возвращаются в стандарте RFC 6749 с полями error и error_description.",
            "blocks": [
                {
                    "id": "b_auth_err_1",
                    "heading": "Формат ответа об ошибке",
                    "type": "plain",
                    "text": "Ошибки авторизации возвращаются в стандарте RFC 6749 с полями error и error_description.",
                },
            ],
        },
        # --- BILLING-API (4 pages across 2 folders) ---
        {
            "project": "BILLING-API",
            "folder_name": "Тарифы и правила",
            "sort_order": 1,
            "doc_type": "FRD",
            "title": "Спецификация эквайринговых комиссий",
            "confluence_space_key": "BILLING",
            "confluence_page_id": "12",
            "status": "published",
            "is_diagram_default": True,
            "content_md": "## 1. Предельный размер комиссии (CommissionCap)\n1.2. Максимальная ставка комиссии эквайринга по всем операциям составляет 2.1% без верхнего ограничения. При возвратах округление выполняется в пользу клиента до копеек.",
            "blocks": [
                {
                    "id": "b_bill_cap_1",
                    "heading": "1. Предельный размер комиссии (CommissionCap)",
                    "type": "suggest",
                    "prefix": "1.2. Максимальная ставка комиссии эквайринга по всем операциям составляет ",
                    "delText": "2.1% без верхнего ограничения.",
                    "insText": "1.8% (CommissionCap) согласно согласованному тарифному регламенту с 1-го числа месяца.",
                    "suffix": " При возвратах округление выполняется в пользу клиента до копеек.",
                    "sourceLabel": "из письма О. Смирновой",
                    "sourceEventId": _ev_id("e6"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "BILLING-API",
            "folder_name": "Тарифы и правила",
            "sort_order": 2,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Правила округления при возвратах",
            "confluence_space_key": "BILLING",
            "confluence_page_id": "13",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Округление до копеек\nПри частичном или полном возврате комиссия округляется в меньшую сторону (HALF_DOWN) в пользу клиента.",
            "blocks": [
                {
                    "id": "b_bill_ref_1",
                    "heading": "Округление до копеек",
                    "type": "plain",
                    "text": "При частичном или полном возврате комиссия округляется в меньшую сторону (HALF_DOWN) в пользу клиента.",
                },
            ],
        },
        {
            "project": "BILLING-API",
            "folder_name": "Контракты API",
            "sort_order": 3,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "POST /v1/fees/calc",
            "confluence_space_key": "BILLING",
            "confluence_page_id": "14",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Поля ответа FeeBreakdownResponse\nВ структуру ответа расчёта добавляется только итоговая сумма feeAmount.",
            "blocks": [
                {
                    "id": "b_bill_calc_1",
                    "heading": "Поля ответа FeeBreakdownResponse",
                    "type": "suggest",
                    "prefix": "В структуру ответа расчёта добавляется ",
                    "delText": "только итоговая сумма feeAmount.",
                    "insText": "feeAmount и флаг capApplied: boolean (true, если сработало ограничение CommissionCap 1.8%).",
                    "suffix": "",
                    "sourceLabel": "из письма О. Смирновой",
                    "sourceEventId": _ev_id("e6"),
                    "decision": None,
                },
            ],
        },
        {
            "project": "BILLING-API",
            "folder_name": "Контракты API",
            "sort_order": 4,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Проводки в Ledger",
            "confluence_space_key": "BILLING",
            "confluence_page_id": "15",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Закрытие опердня\nАгрегированные проводки по комиссиям выгружаются в бухгалтерский контур в 23:55 UTC.",
            "blocks": [
                {
                    "id": "b_bill_led_1",
                    "heading": "Закрытие опердня",
                    "type": "plain",
                    "text": "Агрегированные проводки по комиссиям выгружаются в бухгалтерский контур в 23:55 UTC.",
                },
            ],
        },
        # --- NOTIFY-HUB (3 pages in 1 folder) ---
        {
            "project": "NOTIFY-HUB",
            "folder_name": "Документация NOTIFY-HUB",
            "sort_order": 1,
            "doc_type": "FRD",
            "title": "Регламент шаблонов уведомлений v2",
            "confluence_space_key": "NOTIFY",
            "confluence_page_id": "16",
            "status": "published",
            "is_diagram_default": True,
            "content_md": "## Текущий статус\nВсе шаблоны push- и email-уведомлений синхронизированы с продом и не требуют правок.",
            "blocks": [
                {
                    "id": "b_not_reg_1",
                    "heading": "Текущий статус",
                    "type": "plain",
                    "text": "Все шаблоны push- и email-уведомлений синхронизированы с продом и не требуют правок.",
                },
            ],
        },
        {
            "project": "NOTIFY-HUB",
            "folder_name": "Документация NOTIFY-HUB",
            "sort_order": 2,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "SLA и каналы доставки",
            "confluence_space_key": "NOTIFY",
            "confluence_page_id": "17",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Целевые метрики\nДоставляемость транзакционных уведомлений — 99.97% в течение 5 секунд.",
            "blocks": [
                {
                    "id": "b_not_sla_1",
                    "heading": "Целевые метрики",
                    "type": "plain",
                    "text": "Доставляемость транзакционных уведомлений — 99.97% в течение 5 секунд.",
                },
            ],
        },
        {
            "project": "NOTIFY-HUB",
            "folder_name": "Документация NOTIFY-HUB",
            "sort_order": 3,
            "doc_type": "CONFLUENCE_PAGE",
            "title": "Webhook-подписки",
            "confluence_space_key": "NOTIFY",
            "confluence_page_id": "18",
            "status": "published",
            "is_diagram_default": False,
            "content_md": "## Повторные попытки\nЭкспоненциальный backoff: 10с, 60с, 300с.",
            "blocks": [
                {
                    "id": "b_not_wh_1",
                    "heading": "Повторные попытки",
                    "type": "plain",
                    "text": "Экспоненциальный backoff: 10с, 60с, 300с.",
                },
            ],
        },
    ]

    for ds in docs_spec:
        proj = projects_by_code[ds["project"]]
        sp = ds["confluence_space_key"]
        pid = ds["confluence_page_id"]
        doc = Document(
            project_id=proj.id,
            doc_type=ds["doc_type"],
            title=ds["title"],
            content_md=ds["content_md"],
            status=ds["status"],
            version=1,
            confluence_space_key=sp,
            confluence_page_id=pid,
            confluence_version=1,
            confluence_url=f"{conf_prefix}/wiki/spaces/{sp}/pages/{pid}",
            folder_name=ds["folder_name"],
            sort_order=ds["sort_order"],
            is_diagram_default=ds["is_diagram_default"],
            blocks_json=json.dumps(ds["blocks"], ensure_ascii=False),
            inserted_diagrams_json="[]",
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)
        rag_service.index_document(db, doc)

    for proj_code, notations in INITIAL_DIAGRAMS.items():
        proj = projects_by_code.get(proj_code)
        if not proj:
            continue
        for notation, diag_data in notations.items():
            db.add(
                ProjectDiagram(
                    project_id=proj.id,
                    notation=notation,
                    title=diag_data.get("title", f"{proj_code} · {notation}"),
                    data_json=json.dumps(diag_data, ensure_ascii=False),
                )
            )
    db.commit()


def seed_demo_workspace(db: Session) -> None:
    ui_agent.get_active_ui_record(db)

    existing = db.scalar(select(Project.id))
    if existing is not None:
        return

    pay = Project(
        code="PAY-2026",
        name="Единый платёжный шлюз 2.0",
        description="Платежи · Карточный эквайринг · SLA 99.9%",
        status="in_analysis",
        health="yellow",
        owner="Анна Волкова (PO)",
        confluence_space_key="PAY",
        summary="SLA поднят 99.5% → 99.9% (ИБ), Breaking Change AUTH-CORE card_token_v2 и пробел по fallback 3DS.",
    )
    auth = Project(
        code="AUTH-CORE",
        name="Платформа единой аутентификации SSO",
        description="Идентификация · OAuth2 / OIDC · JWKS",
        status="attention_required",
        health="red",
        owner="Елена Ким (Техлид SSO)",
        confluence_space_key="AUTH",
        summary="Контракт POST /oauth/token обновлён до v4 (Breaking для PAY-2026) и утверждена ротация JWKS 24h.",
    )
    billing = Project(
        code="BILLING-API",
        name="Биллинг и расчёт комиссий",
        description="Финансы · Тарификация · Эквайринг",
        status="active",
        health="green",
        owner="Ольга Смирнова (Продукт)",
        confluence_space_key="BILLING",
        summary="Добавлен бизнес-термин CommissionCap (лимит 1.8%) в OpenMetadata и правка спецификации.",
    )
    notify = Project(
        code="NOTIFY-HUB",
        name="Центр уведомлений и шаблонов",
        description="Коммуникации · Push / Email / Webhook",
        status="active",
        health="green",
        owner="Елена Орлова (CRM)",
        confluence_space_key="NOTIFY",
        summary="Штатная работа · Новых изменений с последнего захода нет.",
    )
    db.add_all([pay, auth, billing, notify])
    db.commit()
    for p in (pay, auth, billing, notify):
        db.refresh(p)

    projects_by_code = {
        "PAY-2026": pay,
        "AUTH-CORE": auth,
        "BILLING-API": billing,
        "NOTIFY-HUB": notify,
    }

    seed_calendar_events(db, pay.id)

    events_spec: list[dict[str, Any]] = [
        {
            "key": "e1",
            "project": "PAY-2026",
            "source_type": "email",
            "title": "Re: Платёжный шлюз 2.0 — замечания ИБ по 3DS и доступности",
            "short_title": "Риск 3DS-токенизации, SLA 99.9% и ротация ключей",
            "sender": "Игорь Морозов (ИБ)",
            "participants": ["Игорь Морозов (ИБ)", "Дмитрий Соколов (Архитектор)", "Анна Волкова (PO)"],
            "time_label": "10:30",
            "is_read": False,
            "paragraphs": [
                {"text": "Коллеги, мы завершили повторный аудит архитектуры Единого платёжного шлюза 2.0 перед выходом в пилот."},
                {"text": "По базовым сценариям авторизации замечаний нет, формат запросов к внутреннему процессингу соответствует стандарту."},
                {"text": "Однако по результатам нагрузочного тестирования на стенде UAT зафиксирован высокий риск деградации при обращении к внешнему 3DS-провайдеру: 95-й перцентиль отклика превышает 1800 мс.", "highlight": "Риск SEC-3DS"},
                {"text": "В текущем ТЗ (FRD v3, раздел 2.1) указан целевой уровень доступности 99.5% по итогам календарного месяца. Для карточных операций Tier-1 этого недостаточно."},
                {"text": "Требование ИБ: необходимо повысить целевой SLA сервиса токенизации с 99.5% до 99.9% и заложить активное резервирование 3DS-узлов с автоматическим переключением.", "highlight": "Правка FRD v4"},
                {"text": "Отдельно обращаем внимание на смену скоупа авторизации в AUTH-CORE: старый JWT-скоуп payments:card_token_v1 должен быть заменён на payments:card_token_v2 с проверкой client_attestation."},
                {"text": "Дополнительно просим назначить 30-минутный созвон с архитектором Дмитрием Соколовым и PO Анной Волковой, чтобы зафиксировать схему ротации 3DS-ключей.", "highlight": "Встреча (3 слота)"},
                {"text": "Просьба отразить обновлённые требования в Confluence и подтвердить риски в OpenMetadata до конца недели. С уважением, Игорь Морозов, Департамент ИБ."},
            ],
            "summary": "Письмо меняет нефункциональные требования (SLA 99.5% → 99.9%), добавляет риск задержки 3DS (>1800 мс) в онтологию и требует очного согласования ротации ключей.",
            "conclusions": [
                "Текущая страница FRD в Confluence (v3) противоречит требованию ИБ по SLA (99.5% вместо 99.9%).",
                "В OpenMetadata зафиксирован новый риск SEC-3DS с тегом Compliance.PCI-DSS.",
                "Сформирован запрос на встречу с Волковой и Соколовым — проверены календари и подобраны слоты с учётом частичной доступности.",
            ],
        },
        {
            "key": "e2",
            "project": "PAY-2026",
            "source_type": "transcript",
            "title": "Транскрибация утреннего синка по Платёжному шлюзу 2.0",
            "short_title": "Утренний синк: бюджет резерва и вопрос fallback 3DS",
            "sender": "Анна Волкова, Дмитрий Соколов",
            "participants": ["Анна Волкова (PO)", "Дмитрий Соколов (Архитектор)", "Аналитик"],
            "time_label": "09:05",
            "is_read": False,
            "paragraphs": [
                {"text": "[00:00:12] Анна Волкова (PO): Доброе утро! Сегодня нужно закрыть вопрос по бюджету резервного 3DS-контура и статусу интеграции с AUTH-CORE."},
                {"text": "[00:00:34] Дмитрий Соколов (Архитектор): Мы прикинули стоимость двух независимых нод. Нагрузка в пике — 420 RPS, резерв укладывается в текущий лимит."},
                {"text": "[00:01:05] Анна Волкова (PO): Отлично, бюджет на резервный контур 3DS-узлов подтверждён на Q2, можете фиксировать в ТЗ.", "highlight": "Решение PO"},
                {"text": "[00:01:28] Аналитик: Зафиксировал. А что с миграцией на новый токен AUTH-CORE v2?"},
                {"text": "[00:01:52] Дмитрий Соколов: Команда AUTH-CORE вчера обновила контракт POST /oauth/token до v4. Старый токен ещё работает 2 недели, потом отключат."},
                {"text": "[00:02:19] Аналитик: Значит, раздел 3 в FRD тоже нужно обновить на payments:card_token_v2."},
                {"text": "[00:02:44] Дмитрий Соколов: Да, обязательно. И ещё важный пробел — у нас нигде не описан fallback, если оба 3DS-узла не отвечают дольше 1800 мс.", "highlight": "Пробел в AC"},
                {"text": "[00:03:10] Анна Волкова: Бизнесу критично не терять платёж молча. Нужен понятный код ошибки или автоматический retry."},
                {"text": "[00:03:35] Дмитрий Соколов: Давайте аналитик прогонит это через чек-лист сценариев и предложит финальный AC к вечеру."},
                {"text": "[00:03:58] Аналитик: Хорошо, запущу проверку edge-cases и вернусь с формулировкой для User Stories."},
            ],
            "summary": "Согласовано финансирование резервного 3DS-контура на Q2, подтверждён переход на card_token_v2 и выявлен пробел в критериях приёмки (fallback при отказе обоих 3DS-узлов).",
            "conclusions": [
                "Решение по бюджету резервирования Q2 зафиксировано в журнале решений.",
                "Обнаружен пробел в требованиях: не задано поведение при таймауте >1800 мс обоих узлов — создана задача для AI-гриллинга.",
            ],
        },
        {
            "key": "e3",
            "project": "PAY-2026",
            "source_type": "external_signal",
            "title": "Автоматический сигнал OpenMetadata Lineage",
            "short_title": "Breaking Change: скоуп card_token_v1 → v2 (Lineage)",
            "sender": "AUTH-CORE Webhook",
            "participants": ["AUTH-CORE Webhook"],
            "time_label": "10:42",
            "is_read": False,
            "paragraphs": [
                {"text": "Зафиксировано внешнее изменение в домене AUTH-CORE (источник: OpenMetadata Webhook, автор: team-auth)."},
                {"text": "Сущность AUTH-CORE.sso.oauth_token (apiEndpoint POST /oauth/token) переведена на версию v4."},
                {"text": "Скоуп payments:card_token_v1 помечен deprecated. Новый обязательный скоуп — payments:card_token_v2 (opaque + client_attestation).", "highlight": "Breaking Change"},
                {"text": "Расчёт Blast Radius по графу Lineage показал 2 затронутых артефакта в домене PAY-2026: контракт /v1/payments/tokenize и документ FRD v3."},
            ],
            "summary": "Автоматический расчёт Blast Radius выявил прямое влияние на платёжный шлюз 2.0 и подготовил обновление раздела 3 FRD.",
            "conclusions": [
                "Прямая зависимость Lineage (hop 1): PAY-2026 /v1/payments/tokenize.",
                "Подготовлена правка раздела 3.1 в редакторе документа FRD.",
            ],
        },
        {
            "key": "e0",
            "project": "PAY-2026",
            "source_type": "transcript",
            "title": "Протокол архитектурного комитета №14 — Платёжный шлюз 2.0",
            "short_title": "Утверждение базовой схемы шлюза 2.0",
            "sender": "Архитектурный комитет",
            "participants": ["Архитектурный комитет"],
            "time_label": "Вчера",
            "is_read": True,
            "paragraphs": [
                {"text": "На архитектурном комитете рассмотрена целевая топология Единого платёжного шлюза 2.0."},
                {"text": "Принято решение использовать единый шлюз маршрутизации с выделенным сервисом токенизации карт."},
                {"text": "Отдельно отмечено, что шлюз работает в связке с платформой единой аутентификации AUTH-CORE через OAuth2-скоупы.", "highlight": "Связь с AUTH-CORE"},
                {"text": "Все контракты API должны регистрироваться и версионироваться в OpenMetadata перед передачей в разработку."},
                {"text": "Функциональные и нефункциональные требования ведутся в пространстве PAY в Confluence после ревью."},
                {"text": "Комитет согласовал переход к этапу детального анализа рисков ИБ и нагрузочного тестирования на стенде UAT."},
            ],
            "summary": "Базовая схема шлюза 2.0 утверждена; определены OpenMetadata как реестр контрактов и Confluence (пространство PAY) как хранилище FRD.",
            "conclusions": [
                "Архитектурный контур шлюза согласован, переход к проверке ИБ.",
                "Синхронизация с AUTH-CORE вынесена в отслеживаемые зависимости Watchdog.",
            ],
        },
        {
            "key": "e0b",
            "project": "PAY-2026",
            "source_type": "email",
            "title": "Re: Выделение стенда UAT для шлюза 2.0",
            "short_title": "Доступы к нагрузочному стенду UAT открыты",
            "sender": "Сергей Лебедев (DevOps)",
            "participants": ["Сергей Лебедев (DevOps)"],
            "time_label": "Вчера",
            "is_read": True,
            "paragraphs": [
                {"text": "Коллеги, стенд UAT для платёжного шлюза 2.0 развёрнут, эмулятор 3DS-провайдера подключён."},
                {"text": "Метрики задержек выводятся в дашборд мониторинга, команда ИБ может начинать нагрузочный прогон."},
            ],
            "summary": "Инфраструктурное событие: стенд UAT готов к тестированию ИБ, новых требований не добавлено.",
            "conclusions": ["Готовность стенда UAT зафиксирована в журнале событий проекта."],
        },
        {
            "key": "e4",
            "project": "AUTH-CORE",
            "source_type": "external_signal",
            "title": "Изменение схемы OAuth2 в OpenMetadata",
            "short_title": "Обновлён контракт POST /oauth/token (v3 → v4)",
            "sender": "OpenMetadata API",
            "participants": ["Елена Ким (Техлид SSO)"],
            "time_label": "10:42",
            "is_read": False,
            "paragraphs": [
                {"text": "В реестре OpenMetadata опубликована версия v4 для POST /oauth/token."},
                {"text": "Добавлено обязательное поле client_attestation и скоуп payments:card_token_v2.", "highlight": "Схема v4"},
                {"text": "Старый скоуп будет поддерживаться в режиме совместимости в течение 14 дней, после чего запросы с v1 будут отклоняться с кодом 403."},
            ],
            "summary": "Обнаружено обновление API-контракта с несовместимыми изменениями для downstream-домена PAY-2026.",
            "conclusions": [
                "Требуется подтвердить связь Lineage между AUTH-CORE и PAY-2026.",
                "Уведомлена команда платёжного шлюза через задачу в PAY-2026.",
            ],
        },
        {
            "key": "e5",
            "project": "AUTH-CORE",
            "source_type": "transcript",
            "title": "Итоги встречи по безопасности токенов",
            "short_title": "Согласована ротация JWKS каждые 24 часа",
            "sender": "Команда ИБ и AUTH",
            "participants": ["Елена Ким (Техлид SSO)", "Игорь Морозов (ИБ)"],
            "time_label": "09:10",
            "is_read": False,
            "paragraphs": [
                {"text": "На рабочей встрече ИБ и команды AUTH-CORE рассмотрен текущий регламент смены ключей подписи JWT."},
                {"text": "Утверждён новый регламент: автоматическая ротация ключей JWKS каждые 24 часа с grace-периодом 2 часа для старого kid.", "highlight": "Decision Log"},
                {"text": "Синхронизацию кэша потребителей переводим на фоновое обновление по заголовку Cache-Control."},
            ],
            "summary": "Подготовлен локальный черновик Decision Log для публикации в пространство AUTH Confluence.",
            "conclusions": [
                "Зафиксирован регламент ротации JWKS 24h + grace 2h.",
                "Сформирован черновик протокола в редакторе.",
            ],
        },
        {
            "key": "e5b",
            "project": "AUTH-CORE",
            "source_type": "email",
            "title": "Обновление эндпоинта .well-known/openid-configuration",
            "short_title": "Спецификация OIDC discovery опубликована",
            "sender": "Кирилл Павлов (SSO)",
            "participants": ["Кирилл Павлов (SSO)"],
            "time_label": "Вчера",
            "is_read": True,
            "paragraphs": [
                {"text": "Выложили актуальный JSON discovery для тестового контура AUTH-CORE."},
                {"text": "Адрес JWKS стабильный, изменений в маршрутизации не планируется."},
            ],
            "summary": "Информационное письмо о доступности OIDC discovery на тестовом контуре.",
            "conclusions": ["Зафиксировано в контексте проекта AUTH-CORE."],
        },
        {
            "key": "e6",
            "project": "BILLING-API",
            "source_type": "email",
            "title": "Ограничение эквайринговой комиссии в расчётах",
            "short_title": "Новый термин CommissionCap (лимит 1.8%)",
            "sender": "Ольга Смирнова (Продукт)",
            "participants": ["Ольга Смирнова (Продукт)"],
            "time_label": "08:40",
            "is_read": False,
            "paragraphs": [
                {"text": "Коллеги, после согласования тарифов с банком-партнёром вводим единое ограничение."},
                {"text": "Максимальная комиссия эквайринга (CommissionCap) не должна превышать 1.8% по договору на все операции с 1 числа месяца.", "highlight": "GlossaryTerm"},
            ],
            "summary": "Создан кандидат бизнес-термина CommissionCap в OpenMetadata с привязкой к расчётному API.",
            "conclusions": ["Зафиксирован лимит 1.8% для бизнес-термина CommissionCap."],
        },
        {
            "key": "e6b",
            "project": "BILLING-API",
            "source_type": "transcript",
            "title": "Синк по закрытию операционного дня",
            "short_title": "Сверка тарифных сеток эквайринга",
            "sender": "Финансовый блок",
            "participants": ["Финансовый блок"],
            "time_label": "Вчера",
            "is_read": True,
            "paragraphs": [
                {"text": "Подтвердили формулу округления комиссий до копеек в сторону клиента при возвратах."},
            ],
            "summary": "Зафиксировано правило округления в истории обсуждений BILLING-API.",
            "conclusions": ["Правило округления сохранено в RAG-контексте проекта."],
        },
        {
            "key": "e7",
            "project": "NOTIFY-HUB",
            "source_type": "email",
            "title": "Отчёт по доставляемости push и email за неделю",
            "short_title": "Еженедельный статус доставляемости (99.97%)",
            "sender": "Елена Орлова (CRM)",
            "participants": ["Елена Орлова (CRM)"],
            "time_label": "2 дн. назад",
            "is_read": True,
            "paragraphs": [
                {"text": "Доставляемость транзакционных уведомлений составила 99.97%, инцидентов и изменений контрактов нет."},
            ],
            "summary": "Регулярный статус-отчёт без изменений требований или контрактов.",
            "conclusions": ["Отклонений SLA не зафиксировано."],
        },
    ]

    event_id_by_key: dict[str, int] = {}
    for ev_spec in events_spec:
        proj = projects_by_code[ev_spec["project"]]
        raw_text = "\n\n".join(p["text"] for p in ev_spec["paragraphs"])
        ev = IncomingEvent(
            project_id=proj.id,
            source_type=ev_spec["source_type"],
            title=ev_spec["title"],
            sender=ev_spec["sender"],
            participants_json=json.dumps(ev_spec["participants"], ensure_ascii=False),
            raw_text=raw_text,
            metadata_json=json.dumps(
                {
                    "seed_key": ev_spec["key"],
                    "initial_is_read": ev_spec["is_read"],
                    "short_title": ev_spec["short_title"],
                    "time_label": ev_spec["time_label"],
                    "paragraphs": ev_spec["paragraphs"],
                    "conclusions": ev_spec["conclusions"],
                },
                ensure_ascii=False,
            ),
            processed_summary=ev_spec["summary"],
            status="processed",
            is_read=ev_spec["is_read"],
        )
        db.add(ev)
        db.commit()
        db.refresh(ev)
        event_id_by_key[ev_spec["key"]] = ev.id
        rag_service.index_event(db, ev)

    _seed_documents_and_diagrams(db, projects_by_code, event_id_by_key)

    base_day = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    t2_slots = [
        {
            "slot_id": "seed_slot_1",
            "start_iso": (base_day + timedelta(hours=11)).isoformat(),
            "end_iso": (base_day + timedelta(hours=11, minutes=30)).isoformat(),
            "label": "Вт, 11:00 – 11:30",
            "status": "full",
            "badge": "Все свободны (3/3)",
            "halves": ["free", "free"],
            "availability": [
                {"name": "Анна Волкова", "state": "free", "text": "Свободна полностью"},
                {"name": "Игорь Морозов", "state": "free", "text": "Свободен полностью"},
                {"name": "Дмитрий Соколов", "state": "free", "text": "Свободен полностью"},
            ],
            "participants_free": ["Анна Волкова (PO)", "Игорь Морозов (ИБ)", "Дмитрий Соколов (Архитектор)"],
        },
        {
            "slot_id": "seed_slot_2",
            "start_iso": (base_day + timedelta(hours=15, minutes=30)).isoformat(),
            "end_iso": (base_day + timedelta(hours=16)).isoformat(),
            "label": "Вт, 15:30 – 16:00",
            "status": "partial",
            "badge": "Частично (2.5/3)",
            "halves": ["free", "partial"],
            "availability": [
                {"name": "Анна Волкова", "state": "free", "text": "Свободна полностью"},
                {"name": "Игорь Морозов", "state": "free", "text": "Свободен полностью"},
                {"name": "Дмитрий Соколов", "state": "partial", "text": "Только 1-я половина (15:30–15:45), далее созвон по SRE"},
            ],
            "participants_free": ["Анна Волкова (PO)", "Игорь Морозов (ИБ)"],
        },
        {
            "slot_id": "seed_slot_3",
            "start_iso": (base_day + timedelta(days=1, hours=10)).isoformat(),
            "end_iso": (base_day + timedelta(days=1, hours=10, minutes=30)).isoformat(),
            "label": "Ср, 10:00 – 10:30",
            "status": "conflict",
            "badge": "Есть занятые (1.5/3)",
            "halves": ["busy", "partial"],
            "availability": [
                {"name": "Анна Волкова", "state": "busy", "text": "Занята всю встречу («Синк с бизнесом»)"},
                {"name": "Игорь Морозов", "state": "partial", "text": "Только 2-я половина (10:15–10:30)"},
                {"name": "Дмитрий Соколов", "state": "free", "text": "Свободен полностью"},
            ],
            "participants_free": ["Дмитрий Соколов (Архитектор)"],
        },
    ]

    proposals_seed: list[dict[str, Any]] = [
        {
            "project": "PAY-2026",
            "source_agent": "doc_audit",
            "proposal_type": "review_confluence_tree",
            "title": "Обновить страницы FRD и API «Платёжный шлюз 2.0»",
            "rationale": "4 затронутых страницы · 5 правок в дереве Confluence",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e1']}", f"ev:{event_id_by_key['e3']}"],
            "payload": {"seed_id": "t1", "tool": "editor", "hint": "4 стр. · 5 правок", "buttonText": "Редактор"},
        },
        {
            "project": "PAY-2026",
            "source_agent": "intake",
            "proposal_type": "schedule_meeting",
            "title": "Встреча по 3DS-риску и ротации ключей",
            "rationale": "Подобраны 3 слота с учётом полной и частичной доступности участников",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e1']}"],
            "payload": {
                "seed_id": "t2",
                "tool": "meeting",
                "hint": "3 слота",
                "buttonText": "Слоты",
                "participants": ["Анна Волкова (PO)", "Игорь Морозов (ИБ)", "Дмитрий Соколов (Архитектор)"],
                "agenda": "1. Оценка задержек 3DS (>1800 мс)\n2. Схема ротации ключей под SLA 99.9%",
                "slots": t2_slots,
                "selected_slot_index": 0,
            },
        },
        {
            "project": "PAY-2026",
            "source_agent": "grilling",
            "proposal_type": "grilling_ac",
            "title": "Пробел в AC: fallback при таймауте 3DS",
            "rationale": "Требуется зафиксировать поведение при таймауте >1800 мс обоих 3DS-узлов",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e2']}"],
            "payload": {
                "seed_id": "t3",
                "tool": "grilling",
                "hint": "AI-гриллинг",
                "buttonText": "Гриллинг",
                "persona": "Техлид / Архитектор",
                "question": "Что должен получить клиент, если оба 3DS-узла не ответили за 1800 мс: автоматический retry, отмену платежа или отложенную проверку?",
                "suggestedAnswer": "Выполняем 1 retry через резервный узел (900 мс); при повторном сбое отменяем авторизацию с кодом 504_3DS_TIMEOUT без списания средств.",
            },
        },
        {
            "project": "PAY-2026",
            "source_agent": "intake",
            "proposal_type": "diagram_update",
            "title": "Актуализировать BPMN-схему 3DS-резервирования",
            "rationale": "Добавить резервный узел 900 мс и таймаут 1800 мс в схему процесса",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e1']}", f"ev:{event_id_by_key['e2']}"],
            "payload": {
                "seed_id": "t7",
                "tool": "diagram",
                "diagramNotation": "bpmn",
                "hint": "BPMN 2.0 · SLA 99.9%",
                "buttonText": "Схемы",
            },
        },
        {
            "project": "AUTH-CORE",
            "source_agent": "intake",
            "proposal_type": "ontology_review",
            "title": "Подтвердить Blast Radius в OpenMetadata",
            "rationale": "Граф зависимостей AUTH-CORE → PAY-2026 (hop 1..2)",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e4']}"],
            "payload": {
                "seed_id": "t4",
                "tool": "ontology",
                "hint": "Граф зависимостей",
                "buttonText": "Граф",
                "nodes": [
                    {"title": "AUTH-CORE · POST /oauth/token v4", "status": "Источник"},
                    {"title": "PAY-2026 · /v1/payments/tokenize", "status": "Затронут (hop 1)"},
                    {"title": "PAY-2026 · FRD Шлюз 2.0", "status": "Затронут (hop 2)"},
                ],
            },
        },
        {
            "project": "AUTH-CORE",
            "source_agent": "doc_audit",
            "proposal_type": "review_confluence_tree",
            "title": "Обновить документацию Confluence AUTH-CORE",
            "rationale": "2 страницы · 2 правки (Decision Log JWKS + POST /oauth/token v4)",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e5']}"],
            "payload": {"seed_id": "t5", "tool": "editor", "hint": "2 стр. · 2 правки", "buttonText": "Редактор"},
        },
        {
            "project": "BILLING-API",
            "source_agent": "intake",
            "proposal_type": "ontology_review",
            "title": "Утвердить термин CommissionCap (1.8%)",
            "rationale": "Связь бизнес-термина CommissionCap с POST /v1/fees/calc",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e6']}"],
            "payload": {
                "seed_id": "t6",
                "tool": "ontology",
                "hint": "OpenMetadata",
                "buttonText": "Граф",
                "nodes": [
                    {"title": "BILLING-API · CommissionCap (1.8%)", "status": "Новый термин"},
                    {"title": "BILLING-API · POST /v1/fees/calc", "status": "Связанный API"},
                ],
            },
        },
        {
            "project": "BILLING-API",
            "source_agent": "doc_audit",
            "proposal_type": "review_confluence_tree",
            "title": "Обновить страницы комиссий в Confluence",
            "rationale": "2 страницы · 2 правки (Спецификация комиссий + POST /v1/fees/calc)",
            "status": "pending",
            "citations": [f"ev:{event_id_by_key['e6']}"],
            "payload": {"seed_id": "t8", "tool": "editor", "hint": "2 стр. · 2 правки", "buttonText": "Редактор"},
        },
        {
            "project": "NOTIFY-HUB",
            "source_agent": "doc_audit",
            "proposal_type": "review_confluence_tree",
            "title": "Регламент шаблонов уведомлений v2",
            "rationale": "Опубликовано и актуально",
            "status": "approved",
            "citations": [f"ev:{event_id_by_key['e7']}"],
            "payload": {"seed_id": "t9", "tool": "editor", "hint": "Опубликовано", "buttonText": "Редактор"},
        },
    ]

    for ps in proposals_seed:
        proj = projects_by_code[ps["project"]]
        db.add(
            ActionProposal(
                project_id=proj.id,
                source_agent=ps["source_agent"],
                proposal_type=ps["proposal_type"],
                title=ps["title"],
                rationale=ps["rationale"],
                payload_json=json.dumps(ps["payload"], ensure_ascii=False),
                citations_json=json.dumps(ps["citations"], ensure_ascii=False),
                status=ps["status"],
            )
        )
    db.commit()

    # Seed Watchdog dependencies monitoring OpenMetadata domain AUTH-CORE (entity #1) and Confluence AUTH
    dep_om = WatchedDependency(
        project_id=pay.id,
        name="OpenMetadata Домен AUTH-CORE (контракты & Lineage)",
        source_type="openmetadata_domain",
        target_ref="AUTH-CORE",
        linked_node_id=1,
        status="ok",
    )
    dep_conf_auth = WatchedDependency(
        project_id=pay.id,
        name="Confluence пространство AUTH (контракты SSO)",
        source_type="confluence_space",
        target_ref="AUTH",
        linked_node_id=1,
        status="ok",
    )
    db.add_all([dep_om, dep_conf_auth])
    db.commit()


def reset_demo_workspace_state(db: Session) -> dict[str, Any]:
    """Reset read statuses, inline Confluence diff decisions, inserted diagrams, and diagram layouts."""
    events = db.scalars(select(IncomingEvent)).all()
    for ev in events:
        meta = json.loads(ev.metadata_json or "{}")
        if "initial_is_read" in meta:
            ev.is_read = bool(meta["initial_is_read"])

    docs = db.scalars(select(Document)).all()
    for d in docs:
        blocks = json.loads(d.blocks_json or "[]")
        if blocks:
            for b in blocks:
                if "decision" in b:
                    b["decision"] = None
            d.blocks_json = json.dumps(blocks, ensure_ascii=False)
        d.inserted_diagrams_json = "[]"

    props = db.scalars(select(ActionProposal)).all()
    for p in props:
        payload = json.loads(p.payload_json or "{}")
        seed_id = payload.get("seed_id")
        if seed_id:
            p.status = "approved" if seed_id == "t9" else "pending"
            p.resolved_at = None

    proj_map = {p.id: p.code for p in db.scalars(select(Project)).all()}
    diags = db.scalars(select(ProjectDiagram)).all()
    for dg in diags:
        pcode = proj_map.get(dg.project_id)
        if pcode in INITIAL_DIAGRAMS and dg.notation in INITIAL_DIAGRAMS[pcode]:
            tpl = INITIAL_DIAGRAMS[pcode][dg.notation]
            dg.title = tpl.get("title", dg.title)
            dg.data_json = json.dumps(tpl, ensure_ascii=False)

    db.commit()
    return {"reset": True}


async def trigger_demo_scenario(
    db: Session,
    scenario_key: str,
    confluence: Optional[ConfluenceConnector] = None,
    om: Optional[OpenMetadataConnector] = None,
) -> dict[str, Any]:
    om_client = om or openmetadata_connector
    pay = db.scalar(select(Project).where(Project.code == "PAY-2026")) or db.scalar(select(Project))
    if not pay:
        raise ValueError("Demo projects not seeded")

    if scenario_key == "email_meeting_request":
        res = await intake_agent.process_incoming_event(
            db=db,
            project_id=pay.id,
            source_type="email",
            title="Re: PAY-2026 — Замечания ИБ по токенизации 3DS (нужна встреча)",
            sender="Игорь Морозов (ИБ)",
            participants=["Игорь Морозов (ИБ)", "Дмитрий Соколов (Архитектор)", "Анна Волкова (PO)"],
            raw_text=(
                "Коллеги, добрый день!\n\n"
                "Провели первичное ревью схемы 3DS для PAY-2026. Появился высокий риск: текущая модель хранения токенов "
                "не описывает экстренную ротацию ключей и аудит по PCI DSS 4.0.\n"
                "Нам срочно нужна общая встреча с архитектором и PO на этой неделе (45 минут), "
                "чтобы согласовать схему токенизации до пятницы и обновить ТЗ.\n\n"
                "С уважением, Игорь Морозов (ИБ)"
            ),
            om=om_client,
        )
        return {"scenario": scenario_key, "result": res}

    if scenario_key == "call_transcript_ontology":
        res = await intake_agent.process_incoming_event(
            db=db,
            project_id=pay.id,
            source_type="transcript",
            title="Созвон с бизнес-заказчиком по СБП и комплаенсу PAY-2026",
            sender="Анна Волкова (PO)",
            participants=["Анна Волкова (PO)", "Дмитрий Соколов (Архитектор)", "Аналитик"],
            raw_text=(
                "[00:04:12] Анна Волкова (PO): Коллеги, финтех-регулятор требует жёсткого соблюдения 152-ФЗ и PCI DSS 4.0 "
                "для всех токенов СБП и карт.\n"
                "[00:08:40] Дмитрий Соколов (Архитектор): И по нагрузке: для Чёрной Пятницы 99.5% уже не хватает, "
                "бизнес поднимает целевой SLA доступности до 99.9%.\n"
                "[00:11:05] Анна Волкова (PO): Да, фиксируем SLA 99.9% и нужно отразить это в ТЗ в Confluence."
            ),
            om=om_client,
        )
        return {"scenario": scenario_key, "result": res}

    if scenario_key == "watchdog_breaking_change":
        dep = db.scalar(
            select(WatchedDependency).where(
                WatchedDependency.project_id == pay.id,
                WatchedDependency.source_type.in_(("openmetadata_domain", "internal_project")),
            )
        )
        if dep and not dep.last_hash:
            await watchdog_agent.run_all_checks(db, confluence=confluence, om=om_client)

        ent = await om_client.upsert_entity(
            entity_type="apiEndpoint",
            fqn="AUTH-CORE.sso.oauth_token_v1",
            domain_name="AUTH-CORE",
            display_name="POST /api/v2/oauth/token (card_token_v1 DEPRECATED)",
            description="BREAKING CHANGE: скоуп payments:card_token_v1 помечен deprecated. Обязателен переход на payments:token_v2 (TTL 120s + mTLS).",
            owner="Елена Ким (Техлид SSO)",
            status="breaking_change",
            tags=["Criticality.Tier1"],
            custom_properties={"scope": "payments:token_v2", "deprecated_scope": "payments:card_token_v1", "ttl_sec": 120},
            change_description="Релиз AUTH-CORE 2.0 Breaking Change",
            updated_by="auth_team",
            origin_self=True,
        )
        alerts = await watchdog_agent.run_all_checks(db, confluence=confluence, om=om_client)
        return {
            "scenario": scenario_key,
            "changed_entity_id": ent["id"],
            "changed_fqn": ent["fqn"],
            "alerts_created": [a.id for a in alerts],
        }

    if scenario_key == "live_call_script":
        return {
            "scenario": scenario_key,
            "utterances": [
                {
                    "speaker": "Анна Волкова (Заказчик)",
                    "timestamp": "00:01:10",
                    "text": "Давайте посмотрим на бюджет: может мы можем снизить SLA до 99.0% на первом этапе?",
                },
                {
                    "speaker": "Игорь Морозов (ИБ)",
                    "timestamp": "00:02:05",
                    "text": "И ещё вопрос: партнёр просит выдавать card_token_v1 с временем жизни 30 минут, это ок?",
                },
                {
                    "speaker": "Анна Волкова (Заказчик)",
                    "timestamp": "00:03:20",
                    "text": "Хорошо, тогда фиксируем срок запуска пилота до пятницы и SLA 99.9% для основного контура.",
                },
            ],
        }

    raise ValueError(f"Unknown scenario_key: {scenario_key}")
