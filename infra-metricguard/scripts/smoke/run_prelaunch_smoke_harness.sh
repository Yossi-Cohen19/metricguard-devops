#!/usr/bin/env bash
# Secret-safe launcher for pre-launch smoke. Uses asm-exec dynamic references;
# never call Secrets Manager directly from this script.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"

ENVIRONMENT="${MG_SMOKE_ENV:-staging}"
case "$ENVIRONMENT" in
  staging)
    : "${MG_SMOKE_API_URL:=https://staging-api.metricguard.io}"
    : "${MG_SMOKE_APP_URL:=https://staging.metricguard.io}"
    : "${MG_SMOKE_CLERK_USERS_SECRET_ID:=metricguard/staging/clerk_users}"
    : "${MG_SMOKE_CLERK_SECRET_ID:=metricguard/staging/clerk}"
    : "${MG_SMOKE_LICENSES_SECRET_ID:=metricguard/staging/prelaunch-smoke}"
    ;;
  production|prod)
    ENVIRONMENT="production"
    : "${MG_SMOKE_API_URL:=https://api.metricguard.io}"
    : "${MG_SMOKE_APP_URL:=https://metricguard.io}"
    : "${MG_SMOKE_CLERK_USERS_SECRET_ID:=metricguard/clerk-users-prod}"
    : "${MG_SMOKE_CLERK_SECRET_ID:=metricguard/clerk-prod}"
    : "${MG_SMOKE_LICENSES_SECRET_ID:=metricguard/prelaunch-smoke-prod}"
    if [[ "${MG_WINDOW_ACK:-}" != "1" ]]; then
      echo "production smoke requires MG_WINDOW_ACK=1; refusing outside the coordinator window" >&2
      exit 2
    fi
    ;;
  *)
    echo "MG_SMOKE_ENV must be staging or production" >&2
    exit 2
    ;;
esac

: "${MG_SMOKE_EVIDENCE_DIR:=${ROOT}/infra-metricguard/scripts/smoke/evidence/prelaunch_${ENVIRONMENT}_$(date -u +%Y%m%dT%H%M%SZ)}"
: "${MG_SMOKE_RUN_ID:=prelaunch_${ENVIRONMENT}_$(date -u +%Y%m%dT%H%M%SZ)}"

mkdir -p "$MG_SMOKE_EVIDENCE_DIR"

exec asm-exec -- env \
  "MG_SMOKE_ENV=${ENVIRONMENT}" \
  "MG_SMOKE_API_URL=${MG_SMOKE_API_URL}" \
  "MG_SMOKE_APP_URL=${MG_SMOKE_APP_URL}" \
  "MG_SMOKE_EVIDENCE_DIR=${MG_SMOKE_EVIDENCE_DIR}" \
  "MG_SMOKE_RUN_ID=${MG_SMOKE_RUN_ID}" \
  "MG_SMOKE_CLI=${MG_SMOKE_CLI:-${ROOT}/.venv/bin/metricguard}" \
  "MG_SMOKE_SECRET_SOURCE=${MG_SMOKE_CLERK_USERS_SECRET_ID}, ${MG_SMOKE_CLERK_SECRET_ID}, ${MG_SMOKE_LICENSES_SECRET_ID} via asm-exec dynamic refs" \
  "MG_SMOKE_CLERK_USERS_JSON={{resolve:secretsmanager:${MG_SMOKE_CLERK_USERS_SECRET_ID}}}" \
  "MG_SMOKE_CLERK_JSON={{resolve:secretsmanager:${MG_SMOKE_CLERK_SECRET_ID}}}" \
  "MG_SMOKE_LICENSES_JSON={{resolve:secretsmanager:${MG_SMOKE_LICENSES_SECRET_ID}}}" \
  "PLAYWRIGHT_PACKAGE=${PLAYWRIGHT_PACKAGE:-/tmp/mg-pw/node_modules/playwright}" \
  "MG_WINDOW_ACK=${MG_WINDOW_ACK:-0}" \
  node "$SCRIPT_DIR/prelaunch_smoke_harness.mjs"
