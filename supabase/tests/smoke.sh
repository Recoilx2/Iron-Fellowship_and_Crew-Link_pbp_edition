#!/bin/bash
# Smoke test: starts the one stack copy from the template and verifies
# its gateway answers with healthy backends behind it. One copy serves
# every ruleset.
#
# The env file must already exist (generate with python3 bin/gen-env.py)
# and live next to docker-compose.yml.
#
#   tests/smoke.sh                        # uses .env
#   ENV_FILE=.env.live tests/smoke.sh
#   CLEANUP=0 tests/smoke.sh              # leave the stack running
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"
PROJECT="ironfellowship"
CLEANUP="${CLEANUP:-1}"

[ -f "$ENV_FILE" ] || { echo "smoke: missing env file $ENV_FILE (run: python3 bin/gen-env.py)" >&2; exit 1; }
[ "$(cd "$(dirname "$ENV_FILE")" && pwd)" = "$ROOT" ] || { echo "smoke: env file must live in $ROOT" >&2; exit 1; }
# Absolute path, so the script works from any working directory.
ENV_FILE="$ROOT/$(basename "$ENV_FILE")"

compose() {
  ENV_FILE="$(basename "$ENV_FILE")" \
    docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$ROOT/docker-compose.yml" "$@"
}

get_var() { grep -E "^$2=" "$1" | cut -d= -f2- || true; }

PORT="$(get_var "$ENV_FILE" API_GW_HTTP_PORT)"
ANON="$(get_var "$ENV_FILE" ANON_KEY)"
SERVICE_ROLE="$(get_var "$ENV_FILE" SERVICE_ROLE_KEY)"
SITE_PORT="$(get_var "$ENV_FILE" SITE_HTTP_PORT)"
[ -n "$PORT" ] && [ -n "$ANON" ] \
  || { echo "smoke: API_GW_HTTP_PORT and ANON_KEY must be set in $ENV_FILE" >&2; exit 1; }
[ -n "$SERVICE_ROLE" ] \
  || { echo "smoke: SERVICE_ROLE_KEY must be set in $ENV_FILE" >&2; exit 1; }
[ -n "$SITE_PORT" ] \
  || { echo "smoke: SITE_HTTP_PORT must be set in $ENV_FILE" >&2; exit 1; }

cleanup() {
  echo "smoke: bringing the stack down"
  compose down >/dev/null 2>&1 || true
}
if [ "$CLEANUP" = "1" ]; then
  trap cleanup EXIT
fi

echo "smoke: starting the stack (gateway port $PORT, site port $SITE_PORT)"
compose up -d

wait_for() {
  # wait_for <label> <curl args...>: polls until curl succeeds (up to 5 min).
  local label="$1"
  shift
  local deadline=$((SECONDS + 300))
  until curl -sf "$@" >/dev/null 2>&1; do
    [ "$SECONDS" -ge "$deadline" ] && { echo "smoke: timed out waiting for $label" >&2; return 1; }
    sleep 5
  done
  echo "smoke: $label up"
}

poll_for() {
  # poll_for <label> <command...>: reruns the command until it succeeds (up to 5 min).
  local label="$1"
  shift
  local deadline=$((SECONDS + 300))
  until "$@" >/dev/null 2>&1; do
    [ "$SECONDS" -ge "$deadline" ] && { echo "smoke: timed out waiting for $label" >&2; return 1; }
    sleep 5
  done
  echo "smoke: $label ok"
}

realtime_healthy() {
  # Liveness via the unauthenticated /healthcheck route (realtime/
  # healthcheck.sh): the /api health endpoint authenticates with an HS256
  # admin secret this stack deliberately does not configure, so it accepts
  # no probe (ticket #152).
  compose exec -T realtime /bin/sh /realtime/healthcheck.sh
}

realtime_tenant_ready() {
  # The seed logs "Tenant set-up successfully" only after the tenant row,
  # its migrations and the janitor pass are done — a deeper check than
  # liveness, so a drifted seed fork fails here instead of silently
  # reopening forgeable tenant tokens (ticket #152).
  compose logs realtime 2>/dev/null | grep -q "Tenant set-up successfully"
}

realtime_tenant_has_no_hs256_secret() {
  # The seed fork must leave the tenant's jwt_secret NULL. A drifted mount
  # would re-seed upstream's well-known constant and reopen forgeable
  # tenant tokens; this check fails CI on that instead (ticket #152).
  local db
  db="$(get_var "$ENV_FILE" POSTGRES_DB)"
  db="${db:-postgres}"
  [ "$(compose exec -T db psql -U postgres -d "$db" -t -A -c \
    "SELECT COALESCE(jwt_secret IS NULL, false) FROM _realtime.tenants WHERE external_id = 'realtime-dev'")" = "t" ]
}

realtime_metrics_refuse_hs256() {
  # The /metrics endpoints must refuse every caller: the release-config
  # fork leaves the metrics verifier no secret, so even a token signed
  # with upstream's well-known seed constant gets 403 (ticket #152).
  # Note what this check proves on its own: it cannot tell "no secret"
  # from "a different secret", because the stack never held this constant.
  # It is the fork's boot behaviour that makes a drifted mount fail loudly
  # — upstream's System.fetch_env! raises without METRICS_JWT_SECRET — so
  # this probe plus a green boot pins the fork in place.
  local token
  token="$(printf '{"alg":"HS256","typ":"JWT"}' | openssl base64 -A | tr '+/' '-_' | tr -d '=').$(printf '{"role":"anon","iat":%s,"exp":%s}' "$(date +%s)" "$(( $(date +%s) + 60 ))" | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
  token="${token}.$(printf '%s' "$token" | openssl dgst -sha256 -hmac 'super-secret-jwt-token-with-at-least-32-characters-long' -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
  [ "$(compose exec -T realtime curl -s -o /dev/null -w '%{http_code}' \
    -H "Authorization: Bearer $token" http://localhost:4000/metrics)" = "403" ]
}

functions_placeholder_ok() {
  # functions_placeholder_ok <gateway-url> <anon-key>
  curl -s -H "apikey: $2" "$1/functions/v1/smoke-probe" | grep -q FUNCTIONS_NOT_CONFIGURED
}

migrate_done() {
  compose logs migrate 2>/dev/null | grep -q "migrate: done"
}

GW="http://localhost:$PORT"
wait_for "auth" -H "apikey: $ANON" "$GW/auth/v1/health"
# The gateway's OpenAPI route only admits the service key; table reads
# below go through the anon key like a real client.
wait_for "rest" -H "apikey: $SERVICE_ROLE" "$GW/rest/v1/"
wait_for "storage" "$GW/storage/v1/status"
wait_for "hocuspocus" "$GW/hocuspocus/"
poll_for "realtime" realtime_healthy
poll_for "realtime tenant" realtime_tenant_ready
poll_for "realtime tenant secret" realtime_tenant_has_no_hs256_secret
poll_for "realtime metrics refuse HS256" realtime_metrics_refuse_hs256
poll_for "functions" functions_placeholder_ok "$GW" "$ANON"
poll_for "migrations" migrate_done

# The site serves the built site carrying the generic default branding.
# The server's site config renames it at runtime once the app loads (#294).
wait_for "site" "http://localhost:$SITE_PORT/"
curl -sf "http://localhost:$SITE_PORT/" | grep -q "Iron Fellowship" \
  || { echo "smoke: site does not serve Iron Fellowship branding" >&2; exit 1; }
echo "smoke: site serves Iron Fellowship"

# The stack lives on its own Docker network (per-project network).
docker network ls --format '{{.Name}}' | grep -q "^${PROJECT}_default$" \
  || { echo "smoke: network ${PROJECT}_default missing" >&2; exit 1; }
echo "smoke: stack on its isolated network"

echo "smoke: OK - the one copy is healthy"
