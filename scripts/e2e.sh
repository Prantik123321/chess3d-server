#!/usr/bin/env bash
# Starts the built app, runs the end-to-end suite against it and always stops it.
set -euo pipefail
PORT="${PORT:-3100}"
DB="${DATABASE_URL:-postgresql://postgres:postgres@127.0.0.1:5432/app_db}"
# The suite registers three players and then the administrator, on an otherwise idle database.
NEXT_ID=$(psql "$DB" -tAc "select last_value + is_called::int from users_id_seq")
export ADMIN_USER_IDS="$((NEXT_ID + 3))" E2E_ADMIN=1
node node_modules/next/dist/bin/next start -p "$PORT" > /tmp/e2e-server.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 0.5; done
BASE_URL="http://127.0.0.1:$PORT" node --test --test-concurrency=1 tests/e2e/api.test.ts
