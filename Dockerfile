FROM node:22-bookworm-slim AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV NEXT_PUBLIC_SAME_ORIGIN=true NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM python:3.11-slim-bookworm

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends nginx gettext-base curl && rm -rf /var/lib/apt/lists/*
COPY --from=frontend-builder /usr/local/bin/node /usr/local/bin/node

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY confluence-sandbox ./confluence-sandbox
COPY openmetadata-sandbox ./openmetadata-sandbox
COPY --from=frontend-builder /app/frontend/.next/standalone ./frontend
COPY --from=frontend-builder /app/frontend/.next/static ./frontend/.next/static
COPY deploy ./deploy

RUN sed -i 's/\r$//' /app/deploy/entrypoint.sh /app/deploy/nginx.conf.template && chmod +x /app/deploy/entrypoint.sh

ENV PORT=7860
EXPOSE 7860

CMD ["/app/deploy/entrypoint.sh"]
