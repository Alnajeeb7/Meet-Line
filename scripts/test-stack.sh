#!/usr/bin/env bash
# Runs a command against the real stack: builds the app, starts the web server and the worker, waits until healthy,
# runs your command, then stops them. Postgres, Redis and LiveKit must already be running (see docker-compose.yml:
# `docker compose up -d postgres redis livekit`).
#
#   scripts/test-stack.sh npm run test:api
#   scripts/test-stack.sh npm run test:e2e
set -euo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL="${DATABASE_URL:-postgres://meetline:meetline@127.0.0.1:5432/meetline}"
export REDIS_URL="${REDIS_URL:-redis://127.0.0.1:6379}"
export LIVEKIT_URL="${LIVEKIT_URL:-ws://127.0.0.1:7880}"
export LIVEKIT_API_KEY="${LIVEKIT_API_KEY:-devkey}"
export LIVEKIT_API_SECRET="${LIVEKIT_API_SECRET:-secretsecretsecretsecretsecretsecret}"
export APP_ORIGIN="${APP_ORIGIN:-http://localhost:3000}"
export TRUSTED_IP_HEADER="${TRUSTED_IP_HEADER:-x-test-ip}"   # tests simulate distinct clients with this header
export METRICS_TOKEN="${METRICS_TOKEN:-test-metrics-token-123456}"
export NODE_ENV=production

npm run migrate
npm run build
# Node is started directly (no npm/npx wrapper), so the PIDs we kill are the real processes.
node node_modules/next/dist/bin/next start -p 3000 > /tmp/meetline-web.log 2>&1 &  WEB=$!
node --import tsx src/worker/index.ts              > /tmp/meetline-worker.log 2>&1 &  WORKER=$!
trap 'kill $WEB $WORKER 2>/dev/null || true' EXIT

for _ in $(seq 1 120); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "$APP_ORIGIN/api/health")" = "200" ] && break
  sleep 0.5
done
curl -fsS "$APP_ORIGIN/api/health" >/dev/null || { echo "app did not become healthy; see /tmp/meetline-web.log"; exit 1; }
"$@"
