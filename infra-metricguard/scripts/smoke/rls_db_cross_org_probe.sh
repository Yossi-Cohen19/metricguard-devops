#!/usr/bin/env bash
# Runtime DB-level RLS probe. Intended to run in-cluster or from a trusted
# operator shell with a metricguard_app-role psql connection.
set -euo pipefail

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '1,80p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if ! ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel 2>/dev/null)"; then
  ROOT="${MG_REPO_ROOT:-$(pwd)}"
fi
RUN_TS="$(date -u +%Y%m%dT%H%M%SZ)"
ENVIRONMENT="${MG_RLS_ENV:-${MG_SMOKE_ENV:-staging}}"
OUT_DIR="${MG_RLS_EVIDENCE_DIR:-${ROOT}/infra-metricguard/scripts/smoke/evidence/rls_db_${ENVIRONMENT}_${RUN_TS}}"
OUT_PATH="${OUT_DIR}/rls_db_cross_org_probe.json"
APP_ROLE="${MG_RLS_DB_APP_ROLE:-metricguard_app}"
FORBIDDEN_ROLE="${MG_RLS_FORBIDDEN_ROLE:-postgres}"

mkdir -p "$OUT_DIR"

is_prod_target() {
  [[ "$ENVIRONMENT" =~ ^prod(uction)?$ ]] ||
    [[ "${MG_RLS_KUBE_CONTEXT:-}" == *prod* ]] ||
    [[ "${MG_RLS_DB_DSN:-}" == *prod* ]]
}

if is_prod_target && [[ "${MG_WINDOW_ACK:-}" != "1" ]]; then
  echo "production DB RLS probe requires MG_WINDOW_ACK=1; refusing outside the coordinator window" >&2
  exit 2
fi

json_escape() {
  jq -Rs .
}

write_summary() {
  local verdict="$1"
  local probes_json="$2"
  jq -n \
    --arg run_id "rls_db_${ENVIRONMENT}_${RUN_TS}" \
    --arg generated_at_utc "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg env "$ENVIRONMENT" \
    --arg script_path "$(realpath --relative-to "$ROOT" "$0" 2>/dev/null || python3 -c 'import os,sys; print(os.path.relpath(sys.argv[1], sys.argv[2]))' "$0" "$ROOT")" \
    --arg verdict "$verdict" \
    --arg app_role "$APP_ROLE" \
    --arg kube_context "${MG_RLS_KUBE_CONTEXT:-}" \
    --argjson dry_run "$DRY_RUN" \
    --argjson probes "$probes_json" \
    '{
      run_id:$run_id,
      generated_at_utc:$generated_at_utc,
      environment:$env,
      script_path:$script_path,
      dry_run:($dry_run == 1),
      app_role:$app_role,
      kube_context_present:($kube_context != ""),
      overall_verdict:$verdict,
      probes:$probes,
      for_claude:{
        db_rls_probe_ready:($verdict == "PASS" or $verdict == "DRY_RUN_PASS"),
        prod_execution_pending:true
      }
    }' >"$OUT_PATH"
  printf '%s\n' "$OUT_PATH"
}

append_probe() {
  local probes="$1" name="$2" verdict="$3" detail="$4"
  jq -c \
    --arg name "$name" \
    --arg verdict "$verdict" \
    --arg detail "$detail" \
    '. + [{probe:$name, verdict:$verdict, detail:$detail}]' <<<"$probes"
}

PROBES='[]'

require_clean_org_id() {
  local name="$1" value="$2"
  if [[ ! "$value" =~ ^org_[A-Za-z0-9]+$ ]]; then
    echo "$name must look like org_<alnum>; refusing unsafe SQL literal" >&2
    exit 2
  fi
}

org_label() {
  local value="$1"
  if [[ "$value" == "$MG_RLS_ORG_A" ]]; then
    printf 'org_a'
  elif [[ "$value" == "$MG_RLS_ORG_B" ]]; then
    printf 'org_b'
  else
    printf 'org_unknown'
  fi
}

if [[ "$DRY_RUN" == "1" ]]; then
  command -v psql >/dev/null 2>&1 || { PROBES="$(append_probe "$PROBES" preflight FAIL "psql not found")"; write_summary "BLOCK" "$PROBES" >/dev/null; exit 1; }
  command -v jq >/dev/null 2>&1 || { echo "jq not found" >&2; exit 1; }
  PROBES="$(append_probe "$PROBES" preflight PASS "dry-run validated required commands and production guard path")"
  PROBES="$(append_probe "$PROBES" sql_scope PASS "would test licenses, sarif_reports, findings with SELECT/UPDATE/DELETE under request org")"
  write_summary "DRY_RUN_PASS" "$PROBES"
  exit 0
fi

: "${MG_RLS_DB_DSN:?set MG_RLS_DB_DSN to a metricguard_app-role psql connection string}"
: "${MG_RLS_ORG_A:?set MG_RLS_ORG_A}"
: "${MG_RLS_ORG_B:?set MG_RLS_ORG_B}"
require_clean_org_id MG_RLS_ORG_A "$MG_RLS_ORG_A"
require_clean_org_id MG_RLS_ORG_B "$MG_RLS_ORG_B"

psql_app() {
  psql "$MG_RLS_DB_DSN" -v ON_ERROR_STOP=1 -Atq "$@"
}

current_user="$(psql_app -c 'SELECT current_user')"
if [[ "$current_user" != "$APP_ROLE" ]]; then
  PROBES="$(append_probe "$PROBES" current_user FAIL "current_user=${current_user}, expected ${APP_ROLE}")"
  write_summary "BLOCK" "$PROBES" >/dev/null
  exit 1
fi
PROBES="$(append_probe "$PROBES" current_user PASS "connected as expected app role")"

bypass="$(psql_app -c "SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user")"
if [[ "$bypass" != "f" ]]; then
  PROBES="$(append_probe "$PROBES" bypassrls FAIL "rolbypassrls=${bypass}, expected f")"
  write_summary "BLOCK" "$PROBES" >/dev/null
  exit 1
fi
PROBES="$(append_probe "$PROBES" bypassrls PASS "app role has no BYPASSRLS")"

probe_direction_table() {
  local viewer="$1" target="$2" table="$3"
  local selected updated deleted viewer_label target_label
  viewer_label="$(org_label "$viewer")"
  target_label="$(org_label "$target")"
  selected="$(psql_app <<SQL
BEGIN;
SELECT set_config('app.org_id', '${viewer}', true);
SELECT COUNT(*) FROM ${table} WHERE org_id = '${target}';
ROLLBACK;
SQL
)"
  selected="$(tail -n 1 <<<"$selected")"
  if [[ "$selected" != "0" ]]; then
    PROBES="$(append_probe "$PROBES" "${table}.${viewer_label}.select_${target_label}" FAIL "selected ${selected} target rows")"
    return
  fi
  PROBES="$(append_probe "$PROBES" "${table}.${viewer_label}.select_${target_label}" PASS "selected zero target rows")"

  updated="$(psql_app <<SQL
BEGIN;
SELECT set_config('app.org_id', '${viewer}', true);
WITH updated AS (UPDATE ${table} SET org_id = org_id WHERE org_id = '${target}' RETURNING 1)
SELECT COUNT(*) FROM updated;
ROLLBACK;
SQL
)"
  updated="$(tail -n 1 <<<"$updated")"
  if [[ "$updated" != "0" ]]; then
    PROBES="$(append_probe "$PROBES" "${table}.${viewer_label}.update_${target_label}" FAIL "updated ${updated} target rows")"
    return
  fi
  PROBES="$(append_probe "$PROBES" "${table}.${viewer_label}.update_${target_label}" PASS "updated zero target rows")"

  deleted="$(psql_app <<SQL
BEGIN;
SELECT set_config('app.org_id', '${viewer}', true);
WITH deleted AS (DELETE FROM ${table} WHERE org_id = '${target}' RETURNING 1)
SELECT COUNT(*) FROM deleted;
ROLLBACK;
SQL
)"
  deleted="$(tail -n 1 <<<"$deleted")"
  if [[ "$deleted" != "0" ]]; then
    PROBES="$(append_probe "$PROBES" "${table}.${viewer_label}.delete_${target_label}" FAIL "deleted ${deleted} target rows")"
    return
  fi
  PROBES="$(append_probe "$PROBES" "${table}.${viewer_label}.delete_${target_label}" PASS "deleted zero target rows")"
}

for table in licenses sarif_reports findings; do
  probe_direction_table "$MG_RLS_ORG_A" "$MG_RLS_ORG_B" "$table"
  probe_direction_table "$MG_RLS_ORG_B" "$MG_RLS_ORG_A" "$table"
done

if psql_app <<SQL >/dev/null 2>&1
BEGIN;
SELECT set_config('app.org_id', '${MG_RLS_ORG_A}', true);
SET ROLE ${FORBIDDEN_ROLE};
ROLLBACK;
SQL
then
  PROBES="$(append_probe "$PROBES" set_role_escape FAIL "SET ROLE ${FORBIDDEN_ROLE} unexpectedly succeeded")"
else
  PROBES="$(append_probe "$PROBES" set_role_escape PASS "SET ROLE ${FORBIDDEN_ROLE} failed as expected")"
fi

if jq -e 'all(.[]; .verdict == "PASS")' <<<"$PROBES" >/dev/null; then
  write_summary "PASS" "$PROBES"
else
  write_summary "BLOCK" "$PROBES"
  exit 2
fi
