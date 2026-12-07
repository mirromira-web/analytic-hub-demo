#!/usr/bin/env bash
set -euo pipefail

export PORT="${PORT:-7860}"

mkdir -p /tmp/analytic_hub_data \
  /tmp/nginx_client_body \
  /tmp/nginx_proxy \
  /tmp/nginx_fastcgi \
  /tmp/nginx_uwsgi \
  /tmp/nginx_scgi

export DATABASE_URL="${DATABASE_URL:-sqlite:////tmp/analytic_hub_data/analyst_hub.db}"
export CONFLUENCE_DB_PATH="${CONFLUENCE_DB_PATH:-/tmp/analytic_hub_data/confluence.db}"
export OPENMETADATA_DB_PATH="${OPENMETADATA_DB_PATH:-/tmp/analytic_hub_data/openmetadata.db}"
export OPENMETADATA_BASE_URL="${OPENMETADATA_BASE_URL:-http://127.0.0.1:8585/api/v1}"
export CONFLUENCE_BASE_URL="${CONFLUENCE_BASE_URL:-http://127.0.0.1:8090/wiki}"
export BACKEND_PUBLIC_URL="${BACKEND_PUBLIC_URL:-http://127.0.0.1:8000}"
export PUBLIC_RELATIVE_LINKS="${PUBLIC_RELATIVE_LINKS:-true}"
export ANALYTIC_HUB_UI_URL="${ANALYTIC_HUB_UI_URL:-/}"
export CONFLUENCE_UI_URL="${CONFLUENCE_UI_URL:-/confluence}"
export LLM_PROVIDER="${LLM_PROVIDER:-mock}"
export EMBEDDING_PROVIDER="${EMBEDDING_PROVIDER:-local}"

(
  cd /app/openmetadata-sandbox
  exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8585
) &

(
  cd /app/confluence-sandbox
  exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8090
) &

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8585/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:8090/health >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

(
  cd /app/backend
  exec python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
) &

(
  cd /app/frontend
  PORT=3000 HOSTNAME=127.0.0.1 exec node server.js
) &

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:3000 >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

envsubst '${PORT}' < /app/deploy/nginx.conf.template > /tmp/nginx.conf
exec nginx -c /tmp/nginx.conf -g 'daemon off;'
