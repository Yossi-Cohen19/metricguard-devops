#!/usr/bin/env bash
# ============================================================================
# MetricGuard RLS staging smoke — Phase 6 P6-SEC-003 / P6-SEC-004
# ============================================================================
# Proves row-level security in a staging/scratch database where pending/020d_rls
# has been applied and the API request role exists.
#
# Required env vars:
#   MG_TEST_DB_DSN      master / BYPASSRLS DSN used to seed and clean up rows
#   MG_TEST_DB_APP_DSN  non-BYPASSRLS request-role DSN used by OrgScopedDB
#
# Optional:
#   MG_ENV              evidence environment label, default "staging"
#   MG_TEST_DB_APP_ROLE expected non-BYPASSRLS request role, default "metricguard_app"
#
# This script does not print DSNs or credential values. Evidence is written to
# scripts/smoke/evidence/rls_<env>_<timestamp>.json.
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
API_DIR="${REPO_ROOT}/infra-metricguard/apps/api"
EVIDENCE_DIR="${SCRIPT_DIR}/evidence"
ENVIRONMENT="${MG_ENV:-staging}"
EXPECTED_APP_ROLE="${MG_TEST_DB_APP_ROLE:-metricguard_app}"
RUN_TS="$(date -u +%Y%m%dT%H%M%SZ)"
RESULT="FAIL"
declare -a STEPS=()

TENANT_TABLES=(
  licenses sarif_reports findings integration_configs teams baselines
  policy_results credit_purchases scan_reservations coupon_redemptions
  scan_errors revoked_jwts policy_bodies admin_audit_log upload_receipts
  sarif_upload_idempotency org_settings orgs
)

log() { printf '[rls-smoke] %s\n' "$*" >&2; }
step() { STEPS+=("$1|$2|${3:-}"); log "$1: $2 ${3:-}"; }

write_evidence() {
  mkdir -p "$EVIDENCE_DIR"
  local json="${EVIDENCE_DIR}/rls_${ENVIRONMENT}_${RUN_TS}.json"
  if ! command -v jq >/dev/null 2>&1; then
    printf 'result=%s env=%s timestamp=%s\n' "$RESULT" "$ENVIRONMENT" "$RUN_TS" >"$json"
    log "evidence: $json"
    return 0
  fi
  local steps_json='[]' s name status detail
  for s in "${STEPS[@]}"; do
    IFS='|' read -r name status detail <<<"$s"
    steps_json="$(jq -c --arg n "$name" --arg s "$status" --arg d "$detail" \
      '. + [{step:$n, status:$s, detail:$d}]' <<<"$steps_json")"
  done
  jq -n --arg env "$ENVIRONMENT" --arg ts "$RUN_TS" --arg result "$RESULT" \
        --argjson steps "$steps_json" \
    '{environment:$env, timestamp:$ts, result:$result, steps:$steps}' >"$json"
  log "evidence: $json"
}
trap write_evidence EXIT

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    step "$1" FAIL "command not found"
    exit 1
  fi
}

require_env() {
  if [[ -z "${!1:-}" ]]; then
    step "$1" FAIL "required env var is unset"
    exit 1
  fi
}

sql_array() {
  local joined=""
  local table
  for table in "${TENANT_TABLES[@]}"; do
    if [[ -n "$joined" ]]; then
      joined+=","
    fi
    joined+="'${table}'"
  done
  printf 'ARRAY[%s]' "$joined"
}

psql_master() {
  psql "$MG_TEST_DB_DSN" -v ON_ERROR_STOP=1 -Atqc "$1"
}

psql_app() {
  psql "$MG_TEST_DB_APP_DSN" -v ON_ERROR_STOP=1 -Atqc "$1"
}

require_cmd psql
require_cmd go
require_env MG_TEST_DB_DSN
require_env MG_TEST_DB_APP_DSN
step preflight PASS "commands and required DSNs present"

master_user="$(psql_master 'SELECT current_user')"
app_user="$(psql_app 'SELECT current_user')"
if [[ -z "$master_user" || -z "$app_user" ]]; then
  step connect FAIL "could not read current_user from one of the DSNs"
  exit 1
fi
step connect PASS "master/app pools reachable"

if [[ "$master_user" == "$app_user" ]]; then
  step role_separation FAIL "master and app DSNs resolve to the same role"
  exit 1
fi
step role_separation PASS "master/app roles are distinct"

if [[ "$app_user" != "$EXPECTED_APP_ROLE" ]]; then
  step app_role_name FAIL "request role current_user=${app_user}, expected=${EXPECTED_APP_ROLE}"
  exit 1
fi
step app_role_name PASS "request role matches expected app role"

master_bypass="$(psql_master 'SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user')"
if [[ "$master_bypass" != "t" ]]; then
  step master_role FAIL "master role must have BYPASSRLS for migrations/background/admin paths"
  exit 1
fi
step master_role PASS "master role has BYPASSRLS"

app_bypass="$(psql_app 'SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user')"
if [[ "$app_bypass" != "f" ]]; then
  step app_role FAIL "request role must not have BYPASSRLS"
  exit 1
fi
step app_role PASS "request role has no BYPASSRLS"

tables_sql="$(sql_array)"
expected_count="${#TENANT_TABLES[@]}"
rls_count="$(psql_master "SELECT COUNT(*) FROM pg_class WHERE relname::text = ANY(${tables_sql}) AND relrowsecurity AND relforcerowsecurity")"
if [[ "$rls_count" != "$expected_count" ]]; then
  step rls_flags FAIL "FORCE RLS tables=${rls_count}/${expected_count}"
  exit 1
fi
step rls_flags PASS "FORCE RLS enabled on ${expected_count} tenant tables"

policy_count="$(psql_master "SELECT COUNT(*) FROM pg_policies WHERE tablename = ANY(${tables_sql}) AND (policyname LIKE '%_org_isolation' OR policyname = 'orgs_self_isolation')")"
if [[ "$policy_count" != "$expected_count" ]]; then
  step rls_policies FAIL "org-isolation policies=${policy_count}/${expected_count}"
  exit 1
fi
step rls_policies PASS "org-isolation policies present"

log "running Go RLS integration tests"
(
  cd "$API_DIR"
  MG_TEST_DB_DSN="$MG_TEST_DB_DSN" \
  MG_TEST_DB_APP_DSN="$MG_TEST_DB_APP_DSN" \
    go test ./internal/handler -run 'TestRLS_' -count=1 -v
)
step go_tests PASS "TestRLS_* passed"

RESULT="PASS"
log "RLS staging smoke PASSED"
