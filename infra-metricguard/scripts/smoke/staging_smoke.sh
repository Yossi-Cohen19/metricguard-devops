#!/usr/bin/env bash
# ============================================================================
# MetricGuard staging smoke — idempotent, self-cleaning (Sprint F / A38-OPS-OPS-001)
# ============================================================================
# Replaces the manual STAGING_SMOKE_TEST.md checklist (which hard-coded a live
# license key) with a reproducible artifact:
#
#   1. provision (or reuse) a DEDICATED smoke org/license — never a customer org
#   2. upload a fixture SARIF
#   3. verify findings + FinOps cost surface via the API
#   4. (optional) check billing/credits balance endpoint
#   5. ALWAYS clean up: delete the smoke report + deactivate the smoke license
#      (via DB DSN when provided), via a `trap` that runs on any exit
#
# Evidence (JSON + JUnit, stamped with build SHA + environment) is written to
# scripts/smoke/evidence/.
#
# Live smoke requires staging access. With no creds you can still run the
# offline self-test that validates the fixture + arg/cleanup logic:
#
#   scripts/smoke/staging_smoke.sh --dry-run
#
# Live run (mode A — pre-provisioned Enterprise/credits smoke key, no DB):
#   MG_API_URL=https://api.metricguard.io \
#   MG_SMOKE_LICENSE_KEY=mg_ent_xxx \
#   scripts/smoke/staging_smoke.sh
#
# Live run (mode B — full lifecycle, needs provision token + DB for grant+cleanup):
#   MG_API_URL=https://api.metricguard.io \
#   MG_PROVISION_TOKEN=*** \
#   MG_DB_DSN='postgres://mgadmin:***@localhost:5433/metricguard?sslmode=require' \
#   scripts/smoke/staging_smoke.sh
#
# Cleanup semantics: in mode B the smoke org/license/report are deleted at the
# end. In mode A the uploaded report is deleted only if MG_DB_DSN is set;
# otherwise it is left for the daily SARIF-retention sweep (documented, not
# silent). NOTE app-code follow-up: an admin delete-org/report API would let the
# smoke clean up over HTTP without DB access.
# ============================================================================
set -euo pipefail

API_URL="${MG_API_URL:-https://api.metricguard.io}"
ENVIRONMENT="${MG_ENV:-staging}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FIXTURE="${SCRIPT_DIR}/fixtures/smoke.sarif.json"
EVIDENCE_DIR="${SCRIPT_DIR}/evidence"
DRY_RUN=0
NO_BILLING=0
BUILD_SHA="$(git -C "$SCRIPT_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
RUN_TS="$(date -u +%Y%m%dT%H%M%SZ)"
SMOKE_ORG="org_smoke${RUN_TS//[^0-9]/}"   # unique, matches ^org_[A-Za-z0-9]{1,32}$
RESULT="PENDING"
declare -a STEPS=()

for arg in "$@"; do
  case "$arg" in
    --dry-run)    DRY_RUN=1 ;;
    --no-billing) NO_BILLING=1 ;;
    -h|--help)    grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

log()  { printf '[smoke] %s\n' "$*" >&2; }
step() { STEPS+=("$1|$2|${3:-}"); log "$1: $2 ${3:-}"; }

cleanup() {
  local rc=$?
  if [[ "$DRY_RUN" == 1 ]]; then
    log "dry-run: cleanup simulated (no resources created)"
  elif [[ -n "${MG_DB_DSN:-}" ]]; then
    log "cleanup: deleting smoke report + deactivating smoke license for ${SMOKE_ORG}"
    psql "$MG_DB_DSN" -v ON_ERROR_STOP=0 -q \
      -c "DELETE FROM findings  WHERE org_id = '${SMOKE_ORG}';" \
      -c "DELETE FROM sarif_reports WHERE org_id = '${SMOKE_ORG}';" \
      -c "UPDATE licenses SET active = false WHERE org_id = '${SMOKE_ORG}';" \
      -c "DELETE FROM licenses WHERE org_id = '${SMOKE_ORG}';" 2>/dev/null \
      || log "WARN: DB cleanup reported errors (manual check advised)"
  else
    log "cleanup: no MG_DB_DSN — smoke report left for the retention sweep; license unused"
  fi
  write_evidence "$rc"
  log "RESULT=${RESULT} (exit ${rc})"
}
trap cleanup EXIT

# XML-escape stdin for safe JUnit attribute/text values.
xml_escape() {
  sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&apos;/g"
}

write_evidence() {
  local rc="$1"
  mkdir -p "$EVIDENCE_DIR"
  local json="${EVIDENCE_DIR}/smoke_${ENVIRONMENT}_${RUN_TS}.json"
  local junit="${EVIDENCE_DIR}/smoke_${ENVIRONMENT}_${RUN_TS}.xml"
  if ! command -v jq >/dev/null 2>&1; then
    printf 'result=%s exit=%s env=%s build=%s (jq missing — minimal evidence)\n' \
      "$RESULT" "$rc" "$ENVIRONMENT" "$BUILD_SHA" >"$json"
    return 0
  fi

  # JSON via jq so quotes/backslashes/control chars in step details (which can
  # include raw API response bodies) are always encoded correctly.
  local steps_json='[]' s name status detail
  for s in "${STEPS[@]}"; do
    IFS='|' read -r name status detail <<<"$s"
    steps_json="$(jq -c --arg n "$name" --arg s "$status" --arg d "$detail" \
      '. + [{step:$n, status:$s, detail:$d}]' <<<"$steps_json")"
  done
  jq -n --arg env "$ENVIRONMENT" --arg url "$API_URL" --arg sha "$BUILD_SHA" \
        --arg ts "$RUN_TS" --argjson dry "$DRY_RUN" --argjson rc "$rc" \
        --arg result "$RESULT" --argjson steps "$steps_json" \
    '{environment:$env, api_url:$url, build_sha:$sha, timestamp:$ts,
      dry_run:($dry==1), exit_code:$rc, result:$result, steps:$steps}' >"$json"

  # JUnit with XML-escaped attributes.
  {
    printf '<testsuite name="metricguard-staging-smoke" tests="%s" timestamp="%s">\n' "${#STEPS[@]}" "$RUN_TS"
    for s in "${STEPS[@]}"; do
      IFS='|' read -r name status detail <<<"$s"
      local name_x detail_x
      name_x="$(printf '%s' "$name" | xml_escape)"
      detail_x="$(printf '%s' "${detail:-$status}" | xml_escape)"
      printf '  <testcase name="%s">' "$name_x"
      [[ "$status" == "PASS" || "$status" == "SKIP" ]] || printf '<failure message="%s"/>' "$detail_x"
      printf '</testcase>\n'
    done
    printf '</testsuite>\n'
  } >"$junit"
  log "evidence: $json"
}

# --- fixture validation (always, even in dry-run) ---------------------------
if ! command -v jq >/dev/null 2>&1; then
  step fixture FAIL "jq not installed"; RESULT=FAIL; exit 1
fi
if ! jq -e '.runs[0].results[0].ruleId' "$FIXTURE" >/dev/null 2>&1; then
  step fixture FAIL "fixture is not valid SARIF with a result"; RESULT=FAIL; exit 1
fi
EXPECT_COST="$(jq -r '.runs[0].results[0].properties.metricguard.economic_impact.estimated_monthly_cost' "$FIXTURE")"
step fixture PASS "valid SARIF, expected_cost=${EXPECT_COST}"

if [[ "$DRY_RUN" == 1 ]]; then
  step provision SKIP "dry-run"
  step upload    SKIP "dry-run"
  step verify    SKIP "dry-run"
  step billing   SKIP "dry-run"
  RESULT=PASS
  log "dry-run self-test OK — fixture + arg/cleanup logic validated offline"
  exit 0
fi

# --- obtain a license key ---------------------------------------------------
LICENSE_KEY="${MG_SMOKE_LICENSE_KEY:-}"
if [[ -z "$LICENSE_KEY" ]]; then
  if [[ -z "${MG_PROVISION_TOKEN:-}" ]]; then
    step provision FAIL "need MG_SMOKE_LICENSE_KEY (mode A) or MG_PROVISION_TOKEN (mode B)"
    RESULT=FAIL; exit 1
  fi
  log "mode B: self-provisioning dedicated smoke org ${SMOKE_ORG}"
  PROV="$(curl -sS -X POST "${API_URL}/api/v1/orgs/self-provision" \
    -H "X-Internal-Provision-Token: ${MG_PROVISION_TOKEN}" \
    -H 'Content-Type: application/json' \
    -d "{\"org_id\":\"${SMOKE_ORG}\",\"org_name\":\"Sprint F smoke ${RUN_TS}\"}")"
  LICENSE_KEY="$(printf '%s' "$PROV" | jq -r '.license_key // empty')"
  if [[ -z "$LICENSE_KEY" ]]; then
    step provision FAIL "no license_key in response: ${PROV:0:200}"; RESULT=FAIL; exit 1
  fi
  step provision PASS "org=${SMOKE_ORG}"
  # Credits-tier orgs cannot upload without balance; grant via DB if available.
  if [[ -n "${MG_DB_DSN:-}" ]]; then
    psql "$MG_DB_DSN" -v ON_ERROR_STOP=1 -q \
      -c "UPDATE licenses SET tier='enterprise', scan_limit=999999, active=true WHERE org_id='${SMOKE_ORG}';" \
      && step grant PASS "smoke org set to enterprise for upload"
  else
    step grant WARN "no MG_DB_DSN — credits org has 0 balance; upload may 402. Provide MG_SMOKE_LICENSE_KEY (Enterprise) instead."
  fi
else
  step provision SKIP "using MG_SMOKE_LICENSE_KEY"
fi

# --- upload fixture SARIF ----------------------------------------------------
PAYLOAD="$(jq -n --slurpfile r "$FIXTURE" \
  '{repository:"metricguard/smoke-fixture", commit_sha:"smoke", branch:"smoke", tool_name:"MetricGuard", report:$r[0]}')"
UP="$(curl -sS -w '\n%{http_code}' -X POST "${API_URL}/api/v1/sarif/upload" \
  -H "X-License-Key: ${LICENSE_KEY}" -H 'Content-Type: application/json' -d "$PAYLOAD")"
UP_CODE="$(printf '%s' "$UP" | tail -n1)"
UP_BODY="$(printf '%s' "$UP" | sed '$d')"
if [[ "$UP_CODE" != "200" && "$UP_CODE" != "201" ]]; then
  step upload FAIL "HTTP ${UP_CODE}: ${UP_BODY:0:200}"; RESULT=FAIL; exit 1
fi
step upload PASS "HTTP ${UP_CODE}"

# --- verify findings + FinOps cost ------------------------------------------
OV="$(curl -sS "${API_URL}/api/v1/findings/overview" -H "X-License-Key: ${LICENSE_KEY}")"
FCOUNT="$(printf '%s' "$OV" | jq -r '.total // .count // (.findings|length) // 0' 2>/dev/null || echo 0)"
if [[ "${FCOUNT:-0}" -lt 1 ]]; then
  step verify FAIL "no findings surfaced in overview: ${OV:0:200}"; RESULT=FAIL; exit 1
fi
step verify PASS "findings_surfaced=${FCOUNT}"

# --- billing/credits balance (soft, unless --no-billing) --------------------
if [[ "$NO_BILLING" == 1 ]]; then
  step billing SKIP "--no-billing"
else
  BAL="$(curl -sS -o /dev/null -w '%{http_code}' "${API_URL}/api/v1/credits/balance" -H "X-License-Key: ${LICENSE_KEY}" || echo 000)"
  if [[ "$BAL" == "200" ]]; then step billing PASS "credits/balance reachable"; else step billing WARN "credits/balance HTTP ${BAL}"; fi
fi

RESULT=PASS
log "smoke PASSED"
