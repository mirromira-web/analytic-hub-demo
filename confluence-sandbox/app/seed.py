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
        ]
        conn.executemany(
            "INSERT INTO spaces (key, name, description, created_at) VALUES (?, ?, ?, ?)",
            spaces,
        )

        pages_seed = [
            {
                "space_key": "PAY",
                "title": "Платёжный шлюз 2.0 — Техническое задание (FRD)",
                "labels": ["frd", "pay-2026", "approved-baseline"],
                "author": "Аналитик (PAY)",
                "body_html": (
                    "<h1>1. Цель и границы проекта</h1>"
                    "<p>Единый платёжный шлюз 2.0 (<code>PAY-2026</code>) консолидирует эквайринг банковских карт, СБП и токенизированные платежи.</p>"
                    "<h2>2. Ключевые функциональные требования</h2>"
                    "<ul>"
                    "<li><strong>REQ-PAY-01:</strong> Поддержка 3DS 2.2 Challenge &amp; Frictionless сценариев.</li>"
                    "<li><strong>REQ-PAY-02:</strong> Авторизация платёжных запросов через SSO-платформу <code>AUTH-CORE</code> по OAuth2 scope <code>payments:card_token_v1</code>.</li>"
                    "<li><strong>REQ-PAY-03:</strong> Хранение и передача карточных токенов через сертифицированный Token Vault.</li>"
                    "</ul>"
                    "<h2>3. Нефункциональные требования (SLA)</h2>"
                    "<p>Целевая доступность сервиса (SLA) составляет <strong>99.5%</strong> в месяц. Время ответа API авторизации платежа p95 &le; 400 мс.</p>"
                    "<h2>4. Открытые вопросы и риски</h2>"
                    "<p>Требуется финальное согласование схемы ротации токенов для 3DS с отделом ИБ.</p>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "Реестр НФТ и SLA (PAY-2026)",
                "labels": ["nfr", "sla", "pay-2026"],
                "author": "Дмитрий Соколов",
                "body_html": (
                    "<h1>Нефункциональные требования PAY-2026</h1>"
                    "<table><thead><tr><th>Метрика</th><th>Целевое значение</th><th>Примечание</th></tr></thead>"
                    "<tbody>"
                    "<tr><td>Доступность (SLA)</td><td>99.5%</td><td>Базовая договорённость Q3</td></tr>"
                    "<tr><td>Latency p95</td><td>&le; 400 ms</td><td>Включая вызов AUTH-CORE</td></tr>"
                    "<tr><td>Соответствие</td><td>PCI DSS 4.0</td><td>Внешний аудит до релиза</td></tr>"
                    "</tbody></table>"
                ),
            },
            {
                "space_key": "PAY",
                "title": "Схема интеграции с SSO и 3DS",
                "labels": ["architecture", "integration", "auth-core"],
                "author": "Дмитрий Соколов",
                "body_html": (
                    "<h1>Интеграция PAY-2026 с AUTH-CORE</h1>"
                    "<p>Для получения временного платёжного токена шлюз вызывает эндпоинт <code>POST /oauth/token</code> сервиса <code>AUTH-CORE</code> со скоупом <code>payments:card_token_v1</code>.</p>"
                    "<p>Срок жизни токена (TTL) — 300 секунд. Формат ответа: <code>{ \"card_token_v1\": \"...\", \"expires_in\": 300 }</code>.</p>"
                ),
            },
            {
                "space_key": "AUTH",
                "title": "SSO API Контракт v1",
                "labels": ["api-contract", "sso", "v1"],
                "author": "Елена Ким",
                "body_html": (
                    "<h1>Контракт AUTH-CORE SSO API v1</h1>"
                    "<p>Актуальный эндпоинт выпуска сервисных токенов: <code>POST /api/v1/oauth/token</code>.</p>"
                    "<h2>Поддерживаемые скоупы</h2>"
                    "<ul>"
                    "<li><code>payments:card_token_v1</code> — активен, используется шлюзом PAY-2026 (TTL 300s).</li>"
                    "<li><code>users:profile_read</code> — чтение базового профиля.</li>"
                    "</ul>"
                    "<p>Изменение или депрекация скоупов требует уведомления зависимых команд за 14 дней.</p>"
                ),
            },
            {
                "space_key": "AUTH",
                "title": "Политика безопасности OAuth-скоупов",
                "labels": ["security", "oauth", "policy"],
                "author": "Игорь Морозов",
                "body_html": (
                    "<h1>Политика ротации и скоупов</h1>"
                    "<p>Все межсервисные токены, передающие платёжные реквизиты, обязаны использовать короткий TTL (&le; 180 секунд) и привязку к mTLS-сертификату клиента.</p>"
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
