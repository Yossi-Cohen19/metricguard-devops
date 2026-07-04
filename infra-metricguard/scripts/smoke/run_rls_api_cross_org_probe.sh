#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"

ENVIRONMENT="${MG_SMOKE_ENV:-staging}"
case "$ENVIRONMENT" in
  staging)
    : "${MG_RLS_API_URL:=https://staging-api.metricguard.io}"
    : "${MG_RLS_LICENSES_SECRET_ID:=metricguard/staging/prelaunch-smoke}"
    ;;
  production|prod)
    ENVIRONMENT="production"
    : "${MG_RLS_API_URL:=https://api.metricguard.io}"
    : "${MG_RLS_LICENSES_SECRET_ID:=metricguard/prelaunch-smoke-prod}"
    if [[ "${MG_WINDOW_ACK:-}" != "1" ]]; then
      echo "production RLS API probe requires MG_WINDOW_ACK=1; refusing outside the coordinator window" >&2
      exit 2
    fi
    ;;
  *)
    echo "MG_SMOKE_ENV must be staging or production" >&2
    exit 2
    ;;
esac

: "${MG_RLS_EVIDENCE_DIR:=${ROOT}/infra-metricguard/scripts/smoke/evidence/rls_api_${ENVIRONMENT}_$(date -u +%Y%m%dT%H%M%SZ)}"
: "${MG_RLS_RUN_ID:=rls_api_${ENVIRONMENT}_$(date -u +%Y%m%dT%H%M%SZ)}"

mkdir -p "$MG_RLS_EVIDENCE_DIR"

exec asm-exec -- env \
  "MG_RLS_API_URL=${MG_RLS_API_URL}" \
  "MG_RLS_EVIDENCE_DIR=${MG_RLS_EVIDENCE_DIR}" \
  "MG_RLS_RUN_ID=${MG_RLS_RUN_ID}" \
  "MG_RLS_SECRET_SOURCE=${MG_RLS_LICENSES_SECRET_ID} via asm-exec dynamic ref" \
  "MG_RLS_LICENSES_JSON={{resolve:secretsmanager:${MG_RLS_LICENSES_SECRET_ID}}}" \
  "MG_WINDOW_ACK=${MG_WINDOW_ACK:-0}" \
  node "$SCRIPT_DIR/rls_api_cross_org_probe.mjs"
