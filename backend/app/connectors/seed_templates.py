from __future__ import annotations

import copy
from typing import Any

INITIAL_DIAGRAMS: dict[str, dict[str, dict[str, Any]]] = {
    "PAY-2026": {
        "bpmn": {
            "title": "PAY-2026 · Процесс оплаты с 3DS-резервом (SLA 99.9%)",
            "lanes": [
                {"id": "lane_client", "label": "Клиентский канал", "y": 20, "height": 130},
                {"id": "lane_gw", "label": "Платёжный шлюз 2.0", "y": 150, "height": 175},
                {"id": "lane_ext", "label": "3DS / AUTH-CORE", "y": 325, "height": 155},
            ],
            "nodes": [
                {"id": "n1", "type": "start", "label": "Запрос оплаты", "subtitle": "Checkout", "x": 95, "y": 85, "accent": "#059669", "omLink": ""},
                {"id": "n2", "type": "serviceTask", "label": "Токенизация карты", "subtitle": "card_token_v2", "x": 255, "y": 230, "accent": "#2563EB", "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "n3", "type": "serviceTask", "label": "Запрос Primary 3DS", "subtitle": "Таймаут 1800 мс", "x": 445, "y": 395, "accent": "#2563EB", "omLink": "PAY-2026.glossary.risk_sec_3ds"},
                {"id": "n4", "type": "xorGateway", "label": "Ответ ≤ 1800 мс?", "subtitle": "XOR", "x": 605, "y": 235, "accent": "#D97706", "omLink": ""},
                {"id": "n5", "type": "serviceTask", "label": "Fallback 3DS Retry", "subtitle": "Резервный узел 900 мс", "x": 770, "y": 395, "accent": "#7C3AED", "omLink": "PAY-2026.infra.3ds_fallback"},
                {"id": "n6", "type": "end", "label": "Платёж авторизован", "subtitle": "200 OK", "x": 925, "y": 85, "accent": "#059669", "omLink": ""},
                {"id": "n7", "type": "end", "label": "Ошибка 504_3DS", "subtitle": "Отмена без списания", "x": 935, "y": 235, "accent": "#DC2626", "omLink": ""},
            ],
            "edges": [
                {"id": "ed1", "from": "n1", "to": "n2", "label": "POST /tokenize", "style": "solid"},
                {"id": "ed2", "from": "n2", "to": "n3", "label": "token v2", "style": "solid"},
                {"id": "ed3", "from": "n3", "to": "n4", "label": "статус 3DS", "style": "solid"},
                {"id": "ed4", "from": "n4", "to": "n6", "label": "Да (Успех)", "style": "solid"},
                {"id": "ed5", "from": "n4", "to": "n5", "label": "Нет (>1800 мс)", "style": "alert"},
                {"id": "ed6", "from": "n5", "to": "n6", "label": "Retry OK", "style": "dashed"},
                {"id": "ed7", "from": "n5", "to": "n7", "label": "Таймаут", "style": "alert"},
            ],
        },
        "uml_sequence": {
            "title": "PAY-2026 · Последовательность 3DS-авторизации и AUTH-CORE v4",
            "lifelines": [
                {"id": "ll1", "label": "Клиент", "stereotype": "«actor»", "x": 110, "omLink": ""},
                {"id": "ll2", "label": "PaymentGateway", "stereotype": "«service»", "x": 310, "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "ll3", "label": "AUTH-CORE v4", "stereotype": "«oauth2»", "x": 520, "omLink": "AUTH-CORE.sso.oauth_token_v1"},
                {"id": "ll4", "label": "3DS Primary", "stereotype": "«external»", "x": 725, "omLink": "PAY-2026.glossary.risk_sec_3ds"},
                {"id": "ll5", "label": "3DS Fallback", "stereotype": "«standby»", "x": 920, "omLink": "PAY-2026.infra.3ds_fallback"},
            ],
            "fragments": [
                {"id": "fr1", "kind": "alt", "label": "timeout > 1800 мс (SLA 99.9%)", "x": 255, "y": 265, "width": 730, "height": 155},
            ],
            "messages": [
                {"id": "m1", "from": "ll1", "to": "ll2", "y": 120, "label": "1. POST /v1/payments/tokenize", "kind": "sync"},
                {"id": "m2", "from": "ll2", "to": "ll3", "y": 165, "label": "2. POST /oauth/token (card_token_v2 + attestation)", "kind": "sync"},
                {"id": "m3", "from": "ll3", "to": "ll2", "y": 205, "label": "3. opaque access_token", "kind": "return"},
                {"id": "m4", "from": "ll2", "to": "ll4", "y": 245, "label": "4. 3DS Challenge (timeout 1800ms)", "kind": "sync"},
                {"id": "m5", "from": "ll4", "to": "ll2", "y": 295, "label": "5. [else] Timeout / 503", "kind": "return"},
                {"id": "m6", "from": "ll2", "to": "ll5", "y": 340, "label": "6. Retry через резервный узел (900ms)", "kind": "async"},
                {"id": "m7", "from": "ll5", "to": "ll1", "y": 390, "label": "7. Статус OK или 504_3DS_TIMEOUT", "kind": "return"},
            ],
        },
        "uml_class": {
            "title": "PAY-2026 · Доменная модель шлюза и рисков OpenMetadata",
            "nodes": [
                {"id": "c1", "kind": "component", "stereotype": "«service»", "label": "PaymentGateway", "x": 80, "y": 70, "width": 225, "attrs": "+ slaTarget: 99.9%\n+ idempotencyKey: UUID", "methods": "+ authorize(req)\n+ routeWithFallback()", "accent": "#2563EB", "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "c2", "kind": "class", "stereotype": "«entity»", "label": "TokenizationRequest", "x": 400, "y": 55, "width": 235, "attrs": "+ scope: card_token_v2\n+ clientAttestation: String", "methods": "+ validateScope()\n+ verifyJwks()", "accent": "#059669", "omLink": "PAY-2026.gateway.token_vault"},
                {"id": "c3", "kind": "interface", "stereotype": "«interface»", "label": "ThreeDSRouter", "x": 730, "y": 65, "width": 225, "attrs": "+ primaryTimeoutMs: 1800\n+ retryTimeoutMs: 900", "methods": "+ challengePrimary()\n+ challengeFallback()", "accent": "#7C3AED", "omLink": "PAY-2026.infra.3ds_fallback"},
                {"id": "c4", "kind": "entity", "stereotype": "«risk»", "label": "RiskSEC3DS", "x": 410, "y": 295, "width": 235, "attrs": "+ thresholdP95: 1800ms\n+ tag: Compliance.PCI-DSS", "methods": "+ emitWatchdogAlert()\n+ triggerFailover()", "accent": "#DC2626", "omLink": "PAY-2026.glossary.risk_sec_3ds"},
            ],
            "edges": [
                {"id": "ce1", "from": "c1", "to": "c2", "label": "uses v2", "rel": "dependency"},
                {"id": "ce2", "from": "c1", "to": "c3", "label": "1..2 nodes", "rel": "association"},
                {"id": "ce3", "from": "c4", "to": "c3", "label": "monitors", "rel": "dependency"},
            ],
        },
        "uml_state": {
            "title": "PAY-2026 · Жизненный цикл 3DS-транзакции",
            "nodes": [
                {"id": "s1", "kind": "initial", "label": "Start", "subtitle": "", "x": 90, "y": 215, "accent": "#111827", "omLink": ""},
                {"id": "s2", "kind": "state", "label": "Tokenized", "subtitle": "scope card_token_v2", "x": 245, "y": 215, "accent": "#2563EB", "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "s3", "kind": "state", "label": "Primary3DSWait", "subtitle": "таймер 1800 мс", "x": 465, "y": 120, "accent": "#D97706", "omLink": "PAY-2026.glossary.risk_sec_3ds"},
                {"id": "s4", "kind": "decision", "label": "Fallback?", "subtitle": "Retry 900 мс", "x": 665, "y": 225, "accent": "#7C3AED", "omLink": "PAY-2026.infra.3ds_fallback"},
                {"id": "s5", "kind": "state", "label": "Authorized", "subtitle": "200 OK", "x": 865, "y": 120, "accent": "#059669", "omLink": ""},
                {"id": "s6", "kind": "final", "label": "504_3DS_TIMEOUT", "subtitle": "Отмена платежа", "x": 865, "y": 330, "accent": "#DC2626", "omLink": ""},
            ],
            "edges": [
                {"id": "se1", "from": "s1", "to": "s2", "label": "create"},
                {"id": "se2", "from": "s2", "to": "s3", "label": "3ds_init"},
                {"id": "se3", "from": "s3", "to": "s5", "label": "ok ≤ 1800ms"},
                {"id": "se4", "from": "s3", "to": "s4", "label": "timeout"},
                {"id": "se5", "from": "s4", "to": "s5", "label": "fallback_ok"},
                {"id": "se6", "from": "s4", "to": "s6", "label": "both_failed"},
            ],
        },
    },
    "AUTH-CORE": {
        "bpmn": {
            "title": "AUTH-CORE · Автоматическая ротация ключей JWKS (24h + grace 2h)",
            "lanes": [
                {"id": "al1", "label": "Scheduler / Vault", "y": 25, "height": 150},
                {"id": "al2", "label": "AUTH-CORE SSO", "y": 175, "height": 155},
                {"id": "al3", "label": "Потребители (PAY-2026)", "y": 330, "height": 135},
            ],
            "nodes": [
                {"id": "an1", "type": "start", "label": "Таймер 24 часа", "subtitle": "Cron", "x": 100, "y": 95, "accent": "#059669", "omLink": ""},
                {"id": "an2", "type": "serviceTask", "label": "Генерация пары kid", "subtitle": "RS256 + публикация", "x": 285, "y": 95, "accent": "#2563EB", "omLink": "AUTH-CORE.service.jwks_keystore"},
                {"id": "an3", "type": "serviceTask", "label": "Окно совместимости", "subtitle": "Grace-период 2 часа", "x": 495, "y": 245, "accent": "#D97706", "omLink": "AUTH-CORE.sso.oauth_token_v1"},
                {"id": "an4", "type": "serviceTask", "label": "Фоновое обновление", "subtitle": "Cache-Control JWKS", "x": 695, "y": 395, "accent": "#2563EB", "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "an5", "type": "end", "label": "Старый kid отозван", "subtitle": "Готово", "x": 890, "y": 245, "accent": "#059669", "omLink": ""},
            ],
            "edges": [
                {"id": "ae1", "from": "an1", "to": "an2", "label": "rotate", "style": "solid"},
                {"id": "ae2", "from": "an2", "to": "an3", "label": "new kid", "style": "solid"},
                {"id": "ae3", "from": "an3", "to": "an4", "label": "JWKS discovery", "style": "dashed"},
                {"id": "ae4", "from": "an3", "to": "an5", "label": "через 2 часа", "style": "solid"},
            ],
        },
        "uml_sequence": {
            "title": "AUTH-CORE · Выпуск токена v4 и проверка client_attestation",
            "lifelines": [
                {"id": "all1", "label": "PAY-2026", "stereotype": "«consumer»", "x": 140, "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "all2", "label": "POST /oauth/token v4", "stereotype": "«endpoint»", "x": 430, "omLink": "AUTH-CORE.sso.oauth_token_v1"},
                {"id": "all3", "label": "JWKS KeyStore", "stereotype": "«vault»", "x": 740, "omLink": "AUTH-CORE.service.jwks_keystore"},
            ],
            "fragments": [
                {"id": "afr1", "kind": "opt", "label": "grace-period 2h (dual kid)", "x": 370, "y": 235, "width": 430, "height": 115},
            ],
            "messages": [
                {"id": "am1", "from": "all1", "to": "all2", "y": 125, "label": "1. TokenRequest(card_token_v2, client_attestation)", "kind": "sync"},
                {"id": "am2", "from": "all2", "to": "all3", "y": 180, "label": "2. signWithActiveKid()", "kind": "sync"},
                {"id": "am3", "from": "all3", "to": "all2", "y": 270, "label": "3. active + previous kid", "kind": "return"},
                {"id": "am4", "from": "all2", "to": "all1", "y": 330, "label": "4. opaque token + Cache-Control", "kind": "return"},
            ],
        },
        "uml_class": {
            "title": "AUTH-CORE · Контракт v4 и политика JWKS",
            "nodes": [
                {"id": "ac1", "kind": "component", "stereotype": "«api v4»", "label": "OAuthTokenEndpoint", "x": 110, "y": 90, "width": 245, "attrs": "+ scope: card_token_v2\n+ clientAttestation: required", "methods": "+ issueOpaqueToken()\n+ rejectDeprecatedV1()", "accent": "#DC2626", "omLink": "AUTH-CORE.sso.oauth_token_v1"},
                {"id": "ac2", "kind": "class", "stereotype": "«security»", "label": "JwksRotationManager", "x": 480, "y": 90, "width": 245, "attrs": "+ rotationInterval: 24h\n+ gracePeriod: 2h", "methods": "+ publishNewKid()\n+ retireExpiredKid()", "accent": "#2563EB", "omLink": "AUTH-CORE.service.jwks_keystore"},
            ],
            "edges": [
                {"id": "ace1", "from": "ac1", "to": "ac2", "label": "signs via", "rel": "association"},
            ],
        },
        "uml_state": {
            "title": "AUTH-CORE · Состояния ключа подписи JWKS",
            "nodes": [
                {"id": "as1", "kind": "initial", "label": "Init", "subtitle": "", "x": 100, "y": 190, "accent": "#111827", "omLink": ""},
                {"id": "as2", "kind": "state", "label": "ActiveKid", "subtitle": "0..24 часа", "x": 300, "y": 190, "accent": "#059669", "omLink": "AUTH-CORE.service.jwks_keystore"},
                {"id": "as3", "kind": "state", "label": "GracePeriod", "subtitle": "2 часа (verify only)", "x": 560, "y": 190, "accent": "#D97706", "omLink": ""},
                {"id": "as4", "kind": "final", "label": "Retired", "subtitle": "Удалён из JWKS", "x": 800, "y": 190, "accent": "#DC2626", "omLink": ""},
            ],
            "edges": [
                {"id": "ase1", "from": "as1", "to": "as2", "label": "generate"},
                {"id": "ase2", "from": "as2", "to": "as3", "label": "24h elapsed"},
                {"id": "ase3", "from": "as3", "to": "as4", "label": "2h grace end"},
            ],
        },
    },
    "BILLING-API": {
        "bpmn": {
            "title": "BILLING-API · Расчёт эквайринговой комиссии с CommissionCap 1.8%",
            "lanes": [
                {"id": "bl1", "label": "Расчётное ядро", "y": 30, "height": 185},
                {"id": "bl2", "label": "Тарифный контур", "y": 215, "height": 185},
            ],
            "nodes": [
                {"id": "bn1", "type": "start", "label": "Событие транзакции", "subtitle": "Purchase / Refund", "x": 100, "y": 120, "accent": "#059669", "omLink": ""},
                {"id": "bn2", "type": "serviceTask", "label": "Расчёт ставки", "subtitle": "POST /v1/fees/calc", "x": 300, "y": 120, "accent": "#2563EB", "omLink": "BILLING-API.api.fees_calc"},
                {"id": "bn3", "type": "xorGateway", "label": "Ставка > 1.8%?", "subtitle": "CommissionCap", "x": 500, "y": 295, "accent": "#D97706", "omLink": "BILLING-API.glossary.commission_cap"},
                {"id": "bn4", "type": "serviceTask", "label": "Применить Cap 1.8%", "subtitle": "Округление до копеек", "x": 700, "y": 295, "accent": "#059669", "omLink": "BILLING-API.glossary.refund_rounding"},
                {"id": "bn5", "type": "end", "label": "Комиссия проведена", "subtitle": "Ledger OK", "x": 895, "y": 120, "accent": "#059669", "omLink": ""},
            ],
            "edges": [
                {"id": "be1", "from": "bn1", "to": "bn2", "label": "amount", "style": "solid"},
                {"id": "be2", "from": "bn2", "to": "bn3", "label": "rawFee", "style": "solid"},
                {"id": "be3", "from": "bn3", "to": "bn4", "label": "Да (> 1.8%)", "style": "alert"},
                {"id": "be4", "from": "bn3", "to": "bn5", "label": "Нет (≤ 1.8%)", "style": "solid"},
                {"id": "be5", "from": "bn4", "to": "bn5", "label": "cappedFee", "style": "solid"},
            ],
        },
        "uml_sequence": {
            "title": "BILLING-API · Расчёт комиссии и проверка CommissionCap",
            "lifelines": [
                {"id": "bll1", "label": "PaymentGateway", "stereotype": "«caller»", "x": 160, "omLink": "PAY-2026.gateway.authorize_3ds"},
                {"id": "bll2", "label": "POST /v1/fees/calc", "stereotype": "«service»", "x": 470, "omLink": "BILLING-API.api.fees_calc"},
                {"id": "bll3", "label": "CommissionCap", "stereotype": "«glossary»", "x": 780, "omLink": "BILLING-API.glossary.commission_cap"},
            ],
            "fragments": [],
            "messages": [
                {"id": "bm1", "from": "bll1", "to": "bll2", "y": 135, "label": "1. calculateFee(amount, merchantId)", "kind": "sync"},
                {"id": "bm2", "from": "bll2", "to": "bll3", "y": 195, "label": "2. getMaxAcquiringRate() -> 1.8%", "kind": "sync"},
                {"id": "bm3", "from": "bll3", "to": "bll2", "y": 255, "label": "3. min(rate, 1.8%) + roundClient", "kind": "return"},
                {"id": "bm4", "from": "bll2", "to": "bll1", "y": 315, "label": "4. FeeBreakdownResponse", "kind": "return"},
            ],
        },
        "uml_class": {
            "title": "BILLING-API · Классы расчёта комиссий и бизнес-термин",
            "nodes": [
                {"id": "bc1", "kind": "component", "stereotype": "«api»", "label": "FeeCalculator", "x": 130, "y": 100, "width": 240, "attrs": "+ baseRate: Decimal\n+ rounding: HALF_DOWN", "methods": "+ calcPurchaseFee()\n+ calcRefundFee()", "accent": "#2563EB", "omLink": "BILLING-API.api.fees_calc"},
                {"id": "bc2", "kind": "entity", "stereotype": "«GlossaryTerm»", "label": "CommissionCap", "x": 490, "y": 100, "width": 240, "attrs": "+ maxPercent: 1.8%\n+ effectiveFrom: 1st", "methods": "+ clampRate(rate)", "accent": "#059669", "omLink": "BILLING-API.glossary.commission_cap"},
            ],
            "edges": [
                {"id": "bce1", "from": "bc1", "to": "bc2", "label": "enforces", "rel": "dependency"},
            ],
        },
        "uml_state": {
            "title": "BILLING-API · Статусы расчёта комиссии",
            "nodes": [
                {"id": "bs1", "kind": "initial", "label": "Init", "subtitle": "", "x": 110, "y": 190, "accent": "#111827", "omLink": ""},
                {"id": "bs2", "kind": "state", "label": "Calculated", "subtitle": "Базовый расчёт", "x": 340, "y": 190, "accent": "#2563EB", "omLink": "BILLING-API.api.fees_calc"},
                {"id": "bs3", "kind": "state", "label": "Capped1_8", "subtitle": "Ограничено 1.8%", "x": 600, "y": 190, "accent": "#059669", "omLink": "BILLING-API.glossary.commission_cap"},
                {"id": "bs4", "kind": "final", "label": "Settled", "subtitle": "В проводку", "x": 840, "y": 190, "accent": "#059669", "omLink": ""},
            ],
            "edges": [
                {"id": "bse1", "from": "bs1", "to": "bs2", "label": "calc"},
                {"id": "bse2", "from": "bs2", "to": "bs3", "label": "rate > 1.8%"},
                {"id": "bse3", "from": "bs3", "to": "bs4", "label": "post"},
            ],
        },
    },
    "NOTIFY-HUB": {
        "bpmn": {
            "title": "NOTIFY-HUB · Отправка транзакционного уведомления",
            "lanes": [
                {"id": "nl1", "label": "Диспетчер уведомлений", "y": 35, "height": 185},
                {"id": "nl2", "label": "Каналы доставки", "y": 220, "height": 170},
            ],
            "nodes": [
                {"id": "nn1", "type": "start", "label": "Событие домена", "subtitle": "Kafka", "x": 110, "y": 125, "accent": "#059669", "omLink": ""},
                {"id": "nn2", "type": "serviceTask", "label": "Рендер шаблона", "subtitle": "TemplateRegistry v2", "x": 360, "y": 125, "accent": "#2563EB", "omLink": "NOTIFY-HUB.api.template_registry"},
                {"id": "nn3", "type": "serviceTask", "label": "Отправка Push/Email", "subtitle": "NotificationDispatcher", "x": 630, "y": 300, "accent": "#059669", "omLink": "NOTIFY-HUB.service.dispatcher"},
                {"id": "nn4", "type": "end", "label": "Доставлено", "subtitle": "200 OK", "x": 890, "y": 300, "accent": "#059669", "omLink": ""},
            ],
            "edges": [
                {"id": "ne1", "from": "nn1", "to": "nn2", "label": "payload", "style": "solid"},
                {"id": "ne2", "from": "nn2", "to": "nn3", "label": "message", "style": "solid"},
                {"id": "ne3", "from": "nn3", "to": "nn4", "label": "ack", "style": "solid"},
            ],
        },
        "uml_sequence": {
            "title": "NOTIFY-HUB · Поток доставки уведомления",
            "lifelines": [
                {"id": "nll1", "label": "Dispatcher", "stereotype": "«service»", "x": 180, "omLink": "NOTIFY-HUB.service.dispatcher"},
                {"id": "nll2", "label": "TemplateRegistry", "stereotype": "«api»", "x": 490, "omLink": "NOTIFY-HUB.api.template_registry"},
                {"id": "nll3", "label": "PushProvider", "stereotype": "«external»", "x": 800, "omLink": ""},
            ],
            "fragments": [],
            "messages": [
                {"id": "nm1", "from": "nll1", "to": "nll2", "y": 140, "label": "1. fetchTemplate(v2)", "kind": "sync"},
                {"id": "nm2", "from": "nll2", "to": "nll1", "y": 210, "label": "2. renderedBody", "kind": "return"},
                {"id": "nm3", "from": "nll1", "to": "nll3", "y": 280, "label": "3. deliver()", "kind": "sync"},
            ],
        },
        "uml_class": {
            "title": "NOTIFY-HUB · Модель диспетчера и реестра шаблонов",
            "nodes": [
                {"id": "nc1", "kind": "component", "stereotype": "«service»", "label": "NotificationDispatcher", "x": 140, "y": 100, "width": 245, "attrs": "+ slaTarget: 99.95%", "methods": "+ dispatch(event)", "accent": "#2563EB", "omLink": "NOTIFY-HUB.service.dispatcher"},
                {"id": "nc2", "kind": "interface", "stereotype": "«api»", "label": "TemplateRegistry", "x": 510, "y": 100, "width": 235, "attrs": "+ version: v2", "methods": "+ render(id, vars)", "accent": "#059669", "omLink": "NOTIFY-HUB.api.template_registry"},
            ],
            "edges": [
                {"id": "nce1", "from": "nc1", "to": "nc2", "label": "renders via", "rel": "dependency"},
            ],
        },
        "uml_state": {
            "title": "NOTIFY-HUB · Статусы доставки",
            "nodes": [
                {"id": "ns1", "kind": "initial", "label": "Queued", "subtitle": "", "x": 140, "y": 190, "accent": "#111827", "omLink": ""},
                {"id": "ns2", "kind": "state", "label": "Sending", "subtitle": "Push / Email", "x": 420, "y": 190, "accent": "#2563EB", "omLink": "NOTIFY-HUB.service.dispatcher"},
                {"id": "ns3", "kind": "final", "label": "Delivered", "subtitle": "99.97% OK", "x": 720, "y": 190, "accent": "#059669", "omLink": ""},
            ],
            "edges": [
                {"id": "nse1", "from": "ns1", "to": "ns2", "label": "pick"},
                {"id": "nse2", "from": "ns2", "to": "ns3", "label": "ack"},
            ],
        },
    },
}


def get_initial_diagram(project_code: str, notation: str) -> dict[str, Any]:
    proj_bundle = INITIAL_DIAGRAMS.get(project_code) or INITIAL_DIAGRAMS["PAY-2026"]
    diag = proj_bundle.get(notation) or proj_bundle["bpmn"]
    return copy.deepcopy(diag)
