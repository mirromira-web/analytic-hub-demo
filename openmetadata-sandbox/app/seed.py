from __future__ import annotations

import json
from datetime import datetime, timezone

from .database import db_session


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def seed_initial_data() -> None:
    with db_session() as conn:
        count = conn.execute("SELECT COUNT(*) FROM domains").fetchone()[0]
        if count > 0:
            return

        now = _now()
        domains = [
            ("PAY-2026", "Платёжный шлюз 2.0", "Домен единого платёжного шлюза, эквайринга и 3DS", "Анна Волкова (PO)", 0.1, now),
            ("AUTH-CORE", "Платформа SSO", "Домен единой аутентификации и OAuth2-токенов", "Елена Ким (Техлид SSO)", 0.1, now),
            ("BILLING-API", "Биллинг и расчёт комиссий", "Финансы, тарификация эквайринга и правила возвратов", "Ольга Смирнова (Продукт)", 0.1, now),
            ("NOTIFY-HUB", "Центр уведомлений и шаблонов", "Коммуникации Push, Email и Webhook-доставка", "Елена Орлова (CRM)", 0.1, now),
        ]
        conn.executemany(
            "INSERT INTO domains (name, display_name, description, owner, version, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            domains,
        )

        classifications = [
            ("Compliance", "Регуляторные стандарты и соответствие", ["PCI_DSS_4_0", "FZ_152"], 0, now),
            ("Criticality", "Критичность бизнес-сервисов", ["Tier1", "Tier2"], 0, now),
            ("FactKind", "Роль термина в инженерной онтологии", ["SLA", "Requirement", "Risk", "OpenQuestion", "Decision"], 0, now),
        ]
        conn.executemany(
            "INSERT INTO classifications (name, description, tags_json, is_dynamic, created_at) VALUES (?, ?, ?, ?, ?)",
            [(c[0], c[1], json.dumps(c[2], ensure_ascii=False), c[3], c[4]) for c in classifications],
        )

        entities_seed = [
            {
                "entity_type": "apiEndpoint",
                "fqn": "AUTH-CORE.sso.oauth_token_v1",
                "name": "oauth_token_v1",
                "display_name": "POST /api/v1/oauth/token (AUTH-CORE)",
                "domain_name": "AUTH-CORE",
                "description": "Выпуск сервисных и платёжных OAuth2-токенов. Активный скоуп: payments:card_token_v1 (TTL 300s).",
                "owner": "Елена Ким (Техлид SSO)",
                "status": "active",
                "tags": ["Criticality.Tier1"],
                "custom_properties": {
                    "scope": "payments:card_token_v1",
                    "ttl_sec": 300,
                    "api_version": "v1",
                    "confidence": 0.96,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "PAY-2026.gateway.authorize_3ds",
                "name": "authorize_3ds",
                "display_name": "POST /api/v2/payments/3ds/authorize",
                "domain_name": "PAY-2026",
                "description": "Авторизация карточного платежа с 3DS 2.2 через токен AUTH-CORE (payments:card_token_v1).",
                "owner": "Дмитрий Соколов (Архитектор)",
                "status": "active",
                "tags": ["Compliance.PCI_DSS_4_0", "Criticality.Tier1"],
                "custom_properties": {
                    "sla": "99.5%",
                    "latency_p95_ms": 400,
                    "auth_scope": "payments:card_token_v1",
                    "confidence": 0.94,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "PAY-2026.gateway.token_vault",
                "name": "token_vault",
                "display_name": "Token Vault Service (3DS)",
                "domain_name": "PAY-2026",
                "description": "Сервис защищённого хранения и токенизации карточных данных PCI DSS.",
                "owner": "Игорь Морозов (ИБ)",
                "status": "active",
                "tags": ["Compliance.PCI_DSS_4_0"],
                "custom_properties": {
                    "rotation_policy": "TBD",
                    "confidence": 0.85,
                },
            },
            {
                "entity_type": "glossaryTerm",
                "fqn": "PAY-2026.glossary.sla_availability",
                "name": "sla_availability",
                "display_name": "Целевой SLA доступности = 99.5%",
                "domain_name": "PAY-2026",
                "description": "Базовая договорённость доступности платёжного шлюза 99.5% и latency p95 <= 400ms.",
                "owner": "Анна Волкова (PO)",
                "status": "approved",
                "tags": ["FactKind.SLA"],
                "custom_properties": {
                    "kind": "SLA",
                    "value": "99.5%",
                    "confidence": 0.9,
                    "acceptance_criteria": "Uptime >= 99.5% за 30 дней",
                },
            },
            {
                "entity_type": "glossaryTerm",
                "fqn": "PAY-2026.glossary.req_sso_auth",
                "name": "req_sso_auth",
                "display_name": "REQ-PAY-02: Авторизация через AUTH-CORE",
                "domain_name": "PAY-2026",
                "description": "Получение токена по скоупу payments:card_token_v1 перед 3DS-челленджем.",
                "owner": "Дмитрий Соколов (Архитектор)",
                "status": "approved",
                "tags": ["FactKind.Requirement"],
                "custom_properties": {
                    "kind": "Requirement",
                    "scope": "payments:card_token_v1",
                    "confidence": 0.92,
                    "acceptance_criteria": "Токен выдаётся за <= 120ms, валидируется шлюзом.",
                },
            },
            {
                "entity_type": "glossaryTerm",
                "fqn": "PAY-2026.glossary.oq_3ds_rotation",
                "name": "oq_3ds_rotation",
                "display_name": "Открытый вопрос: Ротация ключей 3DS Token Vault",
                "domain_name": "PAY-2026",
                "description": "Не определён регламент экстренной ротации ключей при компрометации узла.",
                "owner": "Игорь Морозов (ИБ)",
                "status": "open",
                "tags": ["FactKind.OpenQuestion"],
                "custom_properties": {
                    "kind": "OpenQuestion",
                    "confidence": 0.65,
                },
            },
            {
                "entity_type": "glossaryTerm",
                "fqn": "PAY-2026.glossary.risk_sec_3ds",
                "name": "risk_sec_3ds",
                "display_name": "Risk SEC-3DS (>1800 мс)",
                "domain_name": "PAY-2026",
                "description": "Риск деградации при обращении к внешнему 3DS-провайдеру: p95 превышает 1800 мс.",
                "owner": "Игорь Морозов (ИБ)",
                "status": "open",
                "tags": ["FactKind.Risk", "Compliance.PCI_DSS_4_0"],
                "custom_properties": {
                    "kind": "Risk",
                    "threshold_ms": 1800,
                    "confidence": 0.91,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "PAY-2026.infra.3ds_fallback",
                "name": "3ds_fallback",
                "display_name": "3DS Fallback Cluster",
                "domain_name": "PAY-2026",
                "description": "Активное резервирование 3DS-узлов (Active-Active, retry 900ms, бюджет Q2 OK).",
                "owner": "Дмитрий Соколов (Архитектор)",
                "status": "approved",
                "tags": ["Criticality.Tier1"],
                "custom_properties": {
                    "kind": "Infrastructure",
                    "retry_ms": 900,
                    "confidence": 0.93,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "AUTH-CORE.service.jwks_keystore",
                "name": "jwks_keystore",
                "display_name": "JWKS KeyStore (24h)",
                "domain_name": "AUTH-CORE",
                "description": "Автоматическая ротация ключей подписи JWKS каждые 24 часа с grace-периодом 2 часа (RS256).",
                "owner": "Елена Ким (Техлид SSO)",
                "status": "approved",
                "tags": ["Criticality.Tier1"],
                "custom_properties": {
                    "kind": "Service",
                    "rotation_hours": 24,
                    "grace_hours": 2,
                    "confidence": 0.95,
                },
            },
            {
                "entity_type": "glossaryTerm",
                "fqn": "BILLING-API.glossary.commission_cap",
                "name": "commission_cap",
                "display_name": "CommissionCap (1.8%)",
                "domain_name": "BILLING-API",
                "description": "Максимальная комиссия эквайринга не должна превышать 1.8% по договору.",
                "owner": "Ольга Смирнова (Продукт)",
                "status": "open",
                "tags": ["FactKind.Requirement"],
                "custom_properties": {
                    "kind": "GlossaryTerm",
                    "max_percent": "1.8%",
                    "confidence": 0.92,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "BILLING-API.api.fees_calc",
                "name": "fees_calc",
                "display_name": "POST /v1/fees/calc",
                "domain_name": "BILLING-API",
                "description": "Эндпоинт расчёта комиссий эквайринга и возвратов с поддержкой флага capApplied.",
                "owner": "Ольга Смирнова (Продукт)",
                "status": "active",
                "tags": ["Criticality.Tier1"],
                "custom_properties": {
                    "kind": "API Endpoint",
                    "confidence": 0.94,
                },
            },
            {
                "entity_type": "glossaryTerm",
                "fqn": "BILLING-API.glossary.refund_rounding",
                "name": "refund_rounding",
                "display_name": "RefundRoundingPolicy",
                "domain_name": "BILLING-API",
                "description": "Округление комиссии при возвратах до копеек в пользу клиента (HALF_DOWN).",
                "owner": "Ольга Смирнова (Продукт)",
                "status": "approved",
                "tags": ["FactKind.Decision"],
                "custom_properties": {
                    "kind": "BusinessRule",
                    "mode": "HALF_DOWN",
                    "confidence": 0.95,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "NOTIFY-HUB.service.dispatcher",
                "name": "dispatcher",
                "display_name": "NotificationDispatcher",
                "domain_name": "NOTIFY-HUB",
                "description": "Диспетчер транзакционных уведомлений Push / Email / Webhook (SLA 99.95%).",
                "owner": "Елена Орлова (CRM)",
                "status": "active",
                "tags": ["Criticality.Tier1"],
                "custom_properties": {
                    "kind": "Service",
                    "sla": "99.95%",
                    "confidence": 0.97,
                },
            },
            {
                "entity_type": "apiEndpoint",
                "fqn": "NOTIFY-HUB.api.template_registry",
                "name": "template_registry",
                "display_name": "TemplateRegistry v2",
                "domain_name": "NOTIFY-HUB",
                "description": "Реестр и рендеринг шаблонов Push и Email уведомлений.",
                "owner": "Елена Орлова (CRM)",
                "status": "active",
                "tags": ["Criticality.Tier2"],
                "custom_properties": {
                    "kind": "API Endpoint",
                    "version": "v2",
                    "confidence": 0.96,
                },
            },
        ]

        fqn_to_id: dict[str, int] = {}
        for ent in entities_seed:
            cur = conn.execute(
                """
                INSERT INTO entities (entity_type, fqn, name, display_name, domain_name, description, owner, status, tags_json, custom_properties_json, version, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.1, ?)
                """,
                (
                    ent["entity_type"],
                    ent["fqn"],
                    ent["name"],
                    ent["display_name"],
                    ent["domain_name"],
                    ent["description"],
                    ent["owner"],
                    ent["status"],
                    json.dumps(ent["tags"], ensure_ascii=False),
                    json.dumps(ent["custom_properties"], ensure_ascii=False),
                    now,
                ),
            )
            eid = cur.lastrowid
            fqn_to_id[ent["fqn"]] = eid
            conn.execute(
                """
                INSERT INTO entity_versions (entity_id, version, display_name, description, status, tags_json, custom_properties_json, change_description, updated_by, origin, created_at)
                VALUES (?, 0.1, ?, ?, ?, ?, ?, 'Initial OpenMetadata seed', 'seed', 'seed', ?)
                """,
                (
                    eid,
                    ent["display_name"],
                    ent["description"],
                    ent["status"],
                    json.dumps(ent["tags"], ensure_ascii=False),
                    json.dumps(ent["custom_properties"], ensure_ascii=False),
                    now,
                ),
            )

        lineage_seed = [
            ("AUTH-CORE.sso.oauth_token_v1", "PAY-2026.gateway.authorize_3ds", "OAuth2 scope payments:card_token_v1"),
            ("PAY-2026.gateway.authorize_3ds", "PAY-2026.gateway.token_vault", "Tokenization & 3DS vault"),
            ("AUTH-CORE.sso.oauth_token_v1", "PAY-2026.glossary.req_sso_auth", "Implements auth contract"),
            ("PAY-2026.gateway.authorize_3ds", "PAY-2026.glossary.sla_availability", "Governed by SLA"),
            ("PAY-2026.gateway.authorize_3ds", "PAY-2026.glossary.risk_sec_3ds", "Latency >1800ms risk"),
            ("PAY-2026.gateway.authorize_3ds", "PAY-2026.infra.3ds_fallback", "Fallback retry 900ms"),
            ("AUTH-CORE.sso.oauth_token_v1", "AUTH-CORE.service.jwks_keystore", "Signed by JWKS 24h"),
            ("BILLING-API.api.fees_calc", "BILLING-API.glossary.commission_cap", "Enforces CommissionCap 1.8%"),
            ("BILLING-API.api.fees_calc", "BILLING-API.glossary.refund_rounding", "Applies HALF_DOWN rounding"),
            ("NOTIFY-HUB.service.dispatcher", "NOTIFY-HUB.api.template_registry", "Renders templates v2"),
        ]
        for from_fqn, to_fqn, desc in lineage_seed:
            conn.execute(
                "INSERT INTO lineage_edges (from_entity_id, to_entity_id, description, created_at) VALUES (?, ?, ?, ?)",
                (fqn_to_id[from_fqn], fqn_to_id[to_fqn], desc, now),
            )
