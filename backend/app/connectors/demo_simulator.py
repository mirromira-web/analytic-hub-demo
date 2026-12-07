from __future__ import annotations

from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..agents import intake_agent, ui_agent, watchdog_agent
from ..config import settings
from ..connectors.openmetadata_connector import OpenMetadataConnector, openmetadata_connector
from ..models import Document, Project, WatchedDependency
from ..semantic import rag_service
from .calendar_mock import seed_calendar_events
from .confluence_connector import ConfluenceConnector


def seed_demo_workspace(db: Session) -> None:
    ui_agent.get_active_ui_record(db)

    existing = db.scalar(select(Project.id))
    if existing is not None:
        return

    pay = Project(
        code="PAY-2026",
        name="Единый платёжный шлюз 2.0",
        description="Консолидация карточного эквайринга, СБП и 3DS 2.2 с токенизацией и интеграцией в SSO AUTH-CORE.",
        status="in_analysis",
        health="green",
        owner="Анна Волкова (PO)",
        confluence_space_key="PAY",
        summary="Базовый SLA 99.5%, интеграция с AUTH-CORE через скоуп payments:card_token_v1. Онтология хранится в OpenMetadata.",
    )
    auth = Project(
        code="AUTH-CORE",
        name="Платформа единой аутентификации SSO",
        description="Централизованный OAuth2 / OIDC сервис выпуска сервисных и платёжных токенов.",
        status="active",
        health="green",
        owner="Елена Ким (Техлид SSO)",
        confluence_space_key="AUTH",
        summary="Поддерживает API v1 и скоуп payments:card_token_v1 (TTL 300s). Готовится миграция на token_v2.",
    )
    db.add_all([pay, auth])
    db.commit()
    db.refresh(pay)
    db.refresh(auth)

    seed_calendar_events(db, pay.id)

    # Seed baseline Documents linked to Confluence Sandbox pages
    conf_prefix = "" if settings.public_relative_links else "http://127.0.0.1:8090"
    pay_frd = Document(
        project_id=pay.id,
        doc_type="FRD",
        title="Платёжный шлюз 2.0 — Техническое задание (FRD)",
        content_md=(
            "# 1. Цель и границы проекта\n"
            "Единый платёжный шлюз 2.0 (`PAY-2026`) консолидирует эквайринг банковских карт, СБП и токенизированные платежи.\n\n"
            "## 2. Ключевые функциональные требования\n"
            "- **REQ-PAY-01:** Поддержка 3DS 2.2 Challenge & Frictionless сценариев.\n"
            "- **REQ-PAY-02:** Авторизация платёжных запросов через SSO-платформу `AUTH-CORE` по OAuth2 scope `payments:card_token_v1`.\n"
            "- **REQ-PAY-03:** Хранение и передача карточных токенов через сертифицированный Token Vault.\n\n"
            "## 3. Нефункциональные требования (SLA)\n"
            "Целевая доступность сервиса (SLA) составляет **99.5%** в месяц. Время ответа API авторизации платежа p95 <= 400 мс.\n\n"
            "## 4. Открытые вопросы и риски\n"
            "Требуется финальное согласование схемы ротации токенов для 3DS с отделом ИБ."
        ),
        status="published",
        version=1,
        confluence_space_key="PAY",
        confluence_page_id="1",
        confluence_version=1,
        confluence_url=f"{conf_prefix}/wiki/spaces/PAY/pages/1",
    )
    auth_doc = Document(
        project_id=auth.id,
        doc_type="CONFLUENCE_PAGE",
        title="SSO API Контракт v1",
        content_md=(
            "# Контракт AUTH-CORE SSO API v1\n"
            "Актуальный эндпоинт выпуска сервисных токенов: `POST /api/v1/oauth/token`.\n\n"
            "## Поддерживаемые скоупы\n"
            "- `payments:card_token_v1` — активен, используется шлюзом PAY-2026 (TTL 300s).\n"
            "- `users:profile_read` — чтение базового профиля."
        ),
        status="published",
        version=1,
        confluence_space_key="AUTH",
        confluence_page_id="4",
        confluence_version=1,
        confluence_url=f"{conf_prefix}/wiki/spaces/AUTH/pages/4",
    )
    db.add_all([pay_frd, auth_doc])
    db.commit()
    db.refresh(pay_frd)
    db.refresh(auth_doc)
    rag_service.index_document(db, pay_frd)
    rag_service.index_document(db, auth_doc)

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

        # Mutate AUTH-CORE.sso.oauth_token_v1 directly inside OpenMetadata!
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
