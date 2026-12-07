from __future__ import annotations

import json
from datetime import datetime, timezone

from .database import db_session


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def seed_initial_data() -> None:
    with db_session() as conn:
        count = conn.execute("SELECT COUNT(*) FROM spaces").fetchone()[0]
        if count > 0:
            return

        now = _now()
        spaces = [
            ("PAY", "Платёжный шлюз 2.0 (PAY-2026)", "Документация проекта Единый платёжный шлюз 2.0", now),
            ("AUTH", "Платформа SSO (AUTH-CORE)", "Контракты, OAuth2-скоупы и стандарты аутентификации", now),
            ("BILLING", "Биллинг и комиссии (BILLING-API)", "Тарифы, правила округления и контракты расчёта комиссий", now),
            ("NOTIFY", "Центр уведомлений (NOTIFY-HUB)", "Шаблоны уведомлений, SLA и webhook-подписки", now),
        ]
        conn.executemany(
            "INSERT INTO spaces (key, name, description, created_at) VALUES (?, ?, ?, ?)",
            spaces,
        )

        # Page #1 in PAY MUST stay the main FRD page containing 99.5% and payments:card_token_v1
        # so E2E auto-edit tests and Confluence sync remain 100% consistent.
        pages_seed = [
            # --- PAY (7 pages) ---
            {
                "space_key": "PAY",
                "title": "1. Общее описание и SLA (FRD)",
                "labels": ["frd", "pay-2026", "sla"],
                "author": "Аналитик (PAY)",
                "body_html": (
                    "<h1>1. Общее описание и SLA</h1>"
                    "<h2>1.1. Назначение сервиса</h2>"
                    "<p>Единый платёжный шлюз 2.0 (<code>PAY-2026</code>) обеспечивает маршрутизацию карточных операций, токенизацию и проведение 3DS-аутентификации для всех клиентских каналов.</p>"
                    "<h2>1.2. Надёжность и целевой SLA</h2>"
                    "<p>Целевой уровень доступности сервиса токенизации составляет <strong>99.5%</strong> по итогам календарного месяца. Деградация внешнего шлюза не должна приводить к потере идемпотентности.</p>"
                    "<p>Авторизация выполняется через SSO-платформу <code>AUTH-CORE</code> по OAuth2 scope <code>payments:card_token_v1</code>.</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "2. Интеграция с AUTH-CORE",
                "labels": ["frd", "auth-core", "integration"],
                "author": "Дмитрий Соколов",
                "body_html": (
                    "<h1>2. Интеграция с AUTH-CORE</h1>"
                    "<h2>2.1. Скоупы авторизации</h2>"
                    "<p>Авторизация запросов шлюза выполняется по токену со скоупом <code>payments:card_token_v1</code> (JWT 15m). Проверка подписи кэшируется через JWKS.</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "3. Схема 3DS и fallback-сценарии",
                "labels": ["frd", "3ds", "architecture"],
                "author": "Дмитрий Соколов",
                "body_html": (
                    "<h1>3. Схема 3DS и fallback-сценарии</h1>"
                    "<h2>3.1. Поведение при таймауте 3DS-провайдера</h2>"
                    "<p>Если оба 3DS-узла не ответили за 1800 мс: поведение не регламентировано (ожидание таймаута TCP).</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "POST /v1/payments/tokenize",
                "labels": ["api-contract", "pay-2026"],
                "author": "Дмитрий Соколов",
                "body_html": (
                    "<h1>POST /v1/payments/tokenize</h1>"
                    "<h2>Заголовки запроса</h2>"
                    "<p>Для вызовов токенизации передаётся только <code>Authorization: Bearer &lt;jwt_v1&gt;</code>.</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "Коды ошибок и идемпотентность",
                "labels": ["api-contract", "idempotency"],
                "author": "Аналитик (PAY)",
                "body_html": (
                    "<h1>Коды ошибок и идемпотентность</h1>"
                    "<h2>Ключ идемпотентности</h2>"
                    "<p>Все мутирующие запросы обязаны передавать <code>Idempotency-Key</code> (UUIDv4), TTL хранения состояния в Redis — 24 часа.</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "Ротация ключей 3DS и PCI-DSS",
                "labels": ["security", "pci-dss"],
                "author": "Игорь Морозов",
                "body_html": (
                    "<h1>Ротация ключей 3DS и PCI-DSS</h1>"
                    "<h2>Регламент и риск SEC-3DS</h2>"
                    "<p>Контроль ИБ по 3DS-ключу: плановая ручная смена ключей раз в полгода.</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "Матрица ролей и доступов",
                "labels": ["security", "rbac"],
                "author": "Игорь Морозов",
                "body_html": (
                    "<h1>Матрица ролей и доступов</h1>"
                    "<h2>Роли эксплуатации</h2>"
                    "<p>Доступ к продакшн-ключам 3DS ограничен ролью <code>sec-crypto-admin</code> с подтверждением через Vault.</p>"
                ),
            },
            # --- AUTH (4 pages) ---
            {
                "space_key": "AUTH",
                "title": "Decision Log · Ротация ключей JWKS",
                "labels": ["decision-log", "jwks", "security"],
                "author": "Елена Ким",
                "body_html": (
                    "<h1>Decision Log · Ротация ключей JWKS</h1>"
                    "<h2>1. Принятое решение</h2>"
                    "<p>Регламент ротации: ручное обновление ключей раз в квартал.</p>"
                    "<h2>2. План внедрения</h2>"
                    "<p>Включение автоматической ротации запланировано на релиз 2.4 после обновления потребителя PAY-2026.</p>"
                ),
            },
            {
                "space_key": "AUTH",
                "title": "OIDC Discovery и кэширование",
                "labels": ["oidc", "auth-core"],
                "author": "Кирилл Павлов",
                "body_html": (
                    "<h1>OIDC Discovery и кэширование</h1>"
                    "<h2>Эндпоинт .well-known</h2>"
                    "<p>Адрес JWKS публикуется в <code>.well-known/openid-configuration</code>, кэширование на клиентах управляется заголовком <code>Cache-Control</code>.</p>"
                ),
            },
            {
                "space_key": "AUTH",
                "title": "POST /oauth/token (v3 → v4)",
                "labels": ["api-contract", "sso", "v4"],
                "author": "Елена Ким",
                "body_html": (
                    "<h1>POST /oauth/token (v3 → v4)</h1>"
                    "<h2>Изменение схемы запроса</h2>"
                    "<p>Параметры выпуска токена: скоуп <code>payments:card_token_v1</code> без аттестации клиента.</p>"
                ),
            },
            {
                "space_key": "AUTH",
                "title": "Коды ошибок OAuth2 (401/403)",
                "labels": ["api-contract", "errors"],
                "author": "Елена Ким",
                "body_html": (
                    "<h1>Коды ошибок OAuth2 (401/403)</h1>"
                    "<h2>Формат ответа об ошибке</h2>"
                    "<p>Ошибки авторизации возвращаются в стандарте RFC 6749 с полями <code>error</code> и <code>error_description</code>.</p>"
                ),
            },
            # --- BILLING (4 pages) ---
            {
                "space_key": "BILLING",
                "title": "Спецификация эквайринговых комиссий",
                "labels": ["tariffs", "commission-cap"],
                "author": "Ольга Смирнова",
                "body_html": (
                    "<h1>Спецификация эквайринговых комиссий</h1>"
                    "<h2>1. Предельный размер комиссии (CommissionCap)</h2>"
                    "<p>1.2. Максимальная ставка комиссии эквайринга по всем операциям составляет 2.1% без верхнего ограничения. При возвратах округление выполняется в пользу клиента до копеек.</p>"
                ),
            },
            {
                "space_key": "BILLING",
                "title": "Правила округления при возвратах",
                "labels": ["tariffs", "refunds"],
                "author": "Ольга Смирнова",
                "body_html": (
                    "<h1>Правила округления при возвратах</h1>"
                    "<h2>Округление до копеек</h2>"
                    "<p>При частичном или полном возврате комиссия округляется в меньшую сторону (<code>HALF_DOWN</code>) в пользу клиента.</p>"
                ),
            },
            {
                "space_key": "BILLING",
                "title": "POST /v1/fees/calc",
                "labels": ["api-contract", "billing-api"],
                "author": "Ольга Смирнова",
                "body_html": (
                    "<h1>POST /v1/fees/calc</h1>"
                    "<h2>Поля ответа FeeBreakdownResponse</h2>"
                    "<p>В структуру ответа расчёта добавляется только итоговая сумма <code>feeAmount</code>.</p>"
                ),
            },
            {
                "space_key": "BILLING",
                "title": "Проводки в Ledger",
                "labels": ["ledger", "accounting"],
                "author": "Ольга Смирнова",
                "body_html": (
                    "<h1>Проводки в Ledger</h1>"
                    "<h2>Закрытие опердня</h2>"
                    "<p>Агрегированные проводки по комиссиям выгружаются в бухгалтерский контур в 23:55 UTC.</p>"
                ),
            },
            # --- NOTIFY (3 pages) ---
            {
                "space_key": "NOTIFY",
                "title": "Регламент шаблонов уведомлений v2",
                "labels": ["templates", "notify-hub"],
                "author": "Елена Орлова",
                "body_html": (
                    "<h1>Регламент шаблонов уведомлений v2</h1>"
                    "<h2>Текущий статус</h2>"
                    "<p>Все шаблоны push- и email-уведомлений синхронизированы с продом и не требуют правок.</p>"
                ),
            },
            {
                "space_key": "NOTIFY",
                "title": "SLA и каналы доставки",
                "labels": ["sla", "notify-hub"],
                "author": "Елена Орлова",
                "body_html": (
                    "<h1>SLA и каналы доставки</h1>"
                    "<h2>Целевые метрики</h2>"
                    "<p>Доставляемость транзакционных уведомлений — 99.97% в течение 5 секунд.</p>"
                ),
            },
            {
                "space_key": "NOTIFY",
                "title": "Webhook-подписки",
                "labels": ["webhooks", "notify-hub"],
                "author": "Елена Орлова",
                "body_html": (
                    "<h1>Webhook-подписки</h1>"
                    "<h2>Повторные попытки</h2>"
                    "<p>Экспоненциальный backoff: 10с, 60с, 300с.</p>"
                ),
            },
        ]

        for p in pages_seed:
            cur = conn.execute(
                """
                INSERT INTO pages (space_key, parent_id, title, body_html, labels_json, version, author, updated_at, created_at)
                VALUES (?, NULL, ?, ?, ?, 1, ?, ?, ?)
                """,
                (
                    p["space_key"],
                    p["title"],
                    p["body_html"],
                    json.dumps(p["labels"], ensure_ascii=False),
                    p["author"],
                    now,
                    now,
                ),
            )
            page_id = cur.lastrowid
            conn.execute(
                """
                INSERT INTO page_versions (page_id, version, title, body_html, version_message, author, origin, created_at)
                VALUES (?, 1, ?, ?, ?, ?, 'seed', ?)
                """,
                (page_id, p["title"], p["body_html"], "Initial baseline", p["author"], now),
            )
