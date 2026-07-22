#!/usr/bin/env bash
#
# Orphaned-ciphertext repair runner — the write-side companion to
# run_dek_preflight.sh.
#
# Clears one licenses row whose jwt_token_enc was sealed under key material that
# no longer exists, so the fail-closed migration-044 startup gate can boot. This
# is the D-24 (2026-07-22) Option A remediation. Read
# apps/api/cmd/dek-repair/main.go before running it: the binary refuses to clear
# a row that still decrypts, clears jwt_token_enc and jwt_jti together, records
# the access-reduction gap in license_revocation_gaps, and emits an auditable
# before/after record carrying ciphertext digests rather than ciphertext.
#
# It runs inside an ephemeral pod in the target cluster, so the data key is read
# from the same Kubernetes secret the API pod uses and never reaches an operator
# workstation.
#
# BEFORE RUNNING: drain the writers. cmd/server takes
# `LOCK TABLE licenses IN SHARE ROW EXCLUSIVE MODE` on every boot, so a
# crash-looping API deployment will contend with this repair. Scale the API
# deployment to zero (or suspend the ArgoCD auto-sync that would restore it)
# first, and scale back afterwards.
#
# Usage:
#   scripts/preflight/run_dek_repair.sh staging <org_id>            # dry run
#   scripts/preflight/run_dek_repair.sh staging <org_id> --confirm  # writes
#
# Every run performs the full check sequence. Without --confirm the transaction
# is rolled back, so a dry run is a genuine rehearsal rather than a simulation.
#
# Exit codes (propagated from the binary):
#   0  repaired (or, under a dry run, every check passed)
#   1  REFUSED — an invariant did not hold; nothing was written
#   2  the repair could not run (misconfiguration)
set -euo pipefail

ENVIRONMENT="${1:-}"
ORG_ID="${2:-}"
CONFIRM_FLAG=""
OUT_JSON=""
shift 2 2>/dev/null || true
while [[ $# -gt 0 ]]; do
  case "$1" in
    --confirm) CONFIRM_FLAG="-confirm"; shift ;;
    -o|--output) OUT_JSON="$2"; shift 2 ;;
    -h|--help) sed -n '1,33p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$ENVIRONMENT" || -z "$ORG_ID" ]]; then
  echo "usage: $0 {staging|production} <org_id> [--confirm] [-o record.json]" >&2
  exit 2
fi

# The DB host substring the binary is required to match. This is the interlock
# against running a staging remediation against production by mistake: the
# binary refuses to open a transaction if the resolved host does not contain it.
case "$ENVIRONMENT" in
  staging)
    KUBE_CONTEXT="${MG_PREFLIGHT_CONTEXT:-metricguard-staging}"
    EXPECT_DB_HOST="metricguard-staging-pg"
    ;;
  production)
    KUBE_CONTEXT="${MG_PREFLIGHT_CONTEXT:-metricguard-production}"
    EXPECT_DB_HOST="metricguard-production-pg"
    ;;
  *) echo "usage: $0 {staging|production} <org_id> [--confirm]" >&2; exit 2 ;;
esac

OPERATOR="${MG_REPAIR_OPERATOR:-$(whoami)}"
RULING="${MG_REPAIR_RULING:-D-24}"
NAMESPACE="${MG_PREFLIGHT_NAMESPACE:-metricguard}"
DB_SECRET="${MG_PREFLIGHT_DB_SECRET:-metricguard-db-credentials}"
INT_SECRET="${MG_PREFLIGHT_INT_SECRET:-metricguard-integrations}"
POD="mg-dek-repair-$(date -u +%Y%m%d%H%M%S)"
RUNNER_IMAGE="${MG_PREFLIGHT_RUNNER_IMAGE:-alpine:3.20}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$(cd "${SCRIPT_DIR}/../../apps/api" && pwd)"
WORKDIR="$(mktemp -d)"
BINARY="${WORKDIR}/dek-repair"

cleanup() {
  kubectl --context "$KUBE_CONTEXT" delete pod "$POD" -n "$NAMESPACE" \
    --ignore-not-found --wait=false >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

ARCH="${MG_PREFLIGHT_ARCH:-arm64}"
echo "[repair] building dek-repair (linux/${ARCH}) from ${API_DIR}" >&2
( cd "$API_DIR" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" \
    go build -trimpath -o "$BINARY" ./cmd/dek-repair/ )

echo "[repair] starting ephemeral runner ${POD} in ${KUBE_CONTEXT}/${NAMESPACE}" >&2
kubectl --context "$KUBE_CONTEXT" run "$POD" -n "$NAMESPACE" \
  --image="$RUNNER_IMAGE" --restart=Never --quiet \
  --overrides="$(cat <<JSON
{"spec":{"restartPolicy":"Never","containers":[{"name":"repair","image":"${RUNNER_IMAGE}","command":["sleep","900"],
"env":[
{"name":"MG_DB_HOST","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"host"}}},
{"name":"MG_DB_PORT","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"port"}}},
{"name":"MG_DB_USER","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"username"}}},
{"name":"MG_DB_PASSWORD","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"password"}}},
{"name":"MG_DB_NAME","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"dbname"}}},
{"name":"MG_CRYPTO_DEK","valueFrom":{"secretKeyRef":{"name":"${INT_SECRET}","key":"crypto-data-key"}}}
]}]}}
JSON
)" >/dev/null

kubectl --context "$KUBE_CONTEXT" wait --for=condition=Ready \
  "pod/$POD" -n "$NAMESPACE" --timeout=120s >/dev/null

kubectl --context "$KUBE_CONTEXT" cp "$BINARY" "${NAMESPACE}/${POD}:/tmp/dek-repair" >/dev/null 2>&1
kubectl --context "$KUBE_CONTEXT" exec -n "$NAMESPACE" "$POD" -- chmod +x /tmp/dek-repair

set +e
kubectl --context "$KUBE_CONTEXT" exec -n "$NAMESPACE" "$POD" -- \
  /tmp/dek-repair \
    -env "$ENVIRONMENT" \
    -org "$ORG_ID" \
    -expect-db-host "$EXPECT_DB_HOST" \
    -operator "$OPERATOR" \
    -ruling "$RULING" \
    -json /tmp/record.json \
    $CONFIRM_FLAG
STATUS=$?
set -e

if [[ -n "$OUT_JSON" ]]; then
  kubectl --context "$KUBE_CONTEXT" exec -n "$NAMESPACE" "$POD" -- \
    cat /tmp/record.json > "$OUT_JSON"
  echo "[repair] record written to ${OUT_JSON}" >&2
fi

exit "$STATUS"
