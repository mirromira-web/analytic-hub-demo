---
title: Analytic HUB Demo
emoji: 🧠
colorFrom: indigo
colorTo: blue
sdk: docker
app_port: 7860
---

# Analytic HUB — Единое окно аналитика

Единое рабочее пространство системного и бизнес-аналитика с чётким 3-уровневым разделением источников правды:

- **OpenMetadata (`openmetadata-sandbox/` на `:8585`)** → факты предметной области, системы/API-контракты, бизнес-термины, теги классификации и Lineage-зависимости (без захламления онтологии встречами).
- **Confluence (`confluence-sandbox/` на `:8090`)** → документация (ТЗ/FRD, BRD, User Stories, Decision Log); черновики пишутся в приложении, после аппрува агент публикует/правит страницы в Confluence, а предложенные правки после аппрува вносятся агентом прямо в Confluence.
- **Analytic HUB (`backend/` `:8000` + `frontend/` `:3000`)** → входящие потоки (письма, созвоны, файлы), календарь встреч, Hybrid GraphRAG, аудит контекста, интервью и двойной режим онлайн-гриллинга (чат + Live-суфлёр), Watchdog и настройка UI в чате.

## Deploy to Cloud

### 1. Deploy to Render (1 click, free tier)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/mirromira-web/analytic-hub-demo)

Или перейдите по прямой ссылке:
`https://render.com/deploy?repo=https://github.com/mirromira-web/analytic-hub-demo`

### 2. Deploy to Hugging Face Spaces (16 GB RAM Free)

1. Создайте новый Space на https://huggingface.co/new-space с SDK **Docker** (Blank).
2. Отправьте этот репозиторий в созданный Space:
   ```bash
   git remote add hf https://huggingface.co/spaces/<YOUR_HF_USER>/<YOUR_SPACE_NAME>
   git push hf main
   ```

### 3. Локальный запуск в одном Docker-контейнере

```bash
docker build -t analytic-hub .
docker run -p 7860:7860 analytic-hub
```

После старта откройте `http://localhost:7860` (UI), `http://localhost:7860/confluence` и `http://localhost:7860/openmetadata`.

## Быстрый старт без Docker (Windows PowerShell)

```powershell
cd C:\Users\user\.gemini\antigravity\scratch\Analytic_HUB
.\start-dev.ps1
```

## Подключение к боевому OpenMetadata / Confluence / LLM

Скопируйте `.env.example` в `.env` и заполните:
- `OPENMETADATA_BASE_URL=https://your-openmetadata/api/v1`, `OPENMETADATA_JWT_TOKEN=...`
- `CONFLUENCE_BASE_URL=https://your-domain.atlassian.net/wiki`, `CONFLUENCE_EMAIL=...`, `CONFLUENCE_API_TOKEN=...`
- `LLM_PROVIDER=openai` (или `gemini`), `LLM_API_KEY=...`, `LLM_MODEL=gpt-4o-mini` (или `gemini-2.0-flash`).
