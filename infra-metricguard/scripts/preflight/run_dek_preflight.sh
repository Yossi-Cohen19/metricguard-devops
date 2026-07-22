#!/usr/bin/env bash
#
# Read-only license-DEK decrypt preflight runner.
#
# Answers, BEFORE a deploy, the question that took staging down on 2026-07-22:
# will the fail-closed startup gate in cmd/server (migration 044 +
# backfillLicenseJWTJTIs) be able to decrypt and verify every licenses row's
# jwt_token_enc under the DEK this environment currently holds?
#
# It runs apps/api/cmd/dek-preflight inside an ephemeral pod in the target
# cluster, so the data key and the JWT signing key are read from the same
# Kubernetes secrets the API pod uses and never leave AWS or touch an operator
# workstation. The binary opens a pgx.ReadOnly transaction on a pool that forces
# `default_transaction_read_only = on`; it performs no writes and needs no write
# grant. Reports carry org ids and pass/fail classes only — never plaintext,
# ciphertext, or key material.
#
# Usage:
#   scripts/preflight/run_dek_preflight.sh staging
#   scripts/preflight/run_dek_preflight.sh production [-o report.json]
#
# Exit codes (propagated from the binary):
#   0  the startup gate would pass  -> safe to deploy the gated image
#   1  the startup gate would FAIL CLOSED -> DO NOT DEPLOY
#   2  the preflight could not run (misconfiguration) -> treat as DO NOT DEPLOY
set -euo pipefail

ENVIRONMENT="${1:-}"
shift || true
OUT_JSON=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -o|--output) OUT_JSON="$2"; shift 2 ;;
    -h|--help) sed -n '1,30p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

case "$ENVIRONMENT" in
  staging)    KUBE_CONTEXT="${MG_PREFLIGHT_CONTEXT:-metricguard-staging}" ;;
  production) KUBE_CONTEXT="${MG_PREFLIGHT_CONTEXT:-metricguard-production}" ;;
  *) echo "usage: $0 {staging|production} [-o report.json]" >&2; exit 2 ;;
esac

NAMESPACE="${MG_PREFLIGHT_NAMESPACE:-metricguard}"
DB_SECRET="${MG_PREFLIGHT_DB_SECRET:-metricguard-db-credentials}"
INT_SECRET="${MG_PREFLIGHT_INT_SECRET:-metricguard-integrations}"
POD="mg-dek-preflight-$(date -u +%Y%m%d%H%M%S)"
RUNNER_IMAGE="${MG_PREFLIGHT_RUNNER_IMAGE:-alpine:3.20}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$(cd "${SCRIPT_DIR}/../../apps/api" && pwd)"
WORKDIR="$(mktemp -d)"
BINARY="${WORKDIR}/dek-preflight"

cleanup() {
  kubectl --context "$KUBE_CONTEXT" delete pod "$POD" -n "$NAMESPACE" \
    --ignore-not-found --wait=false >/dev/null 2>&1 || true
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

# Build for the cluster's architecture (EKS node groups are Graviton/arm64).
# Statically linked so it runs on a bare alpine runner with no toolchain.
ARCH="${MG_PREFLIGHT_ARCH:-arm64}"
echo "[preflight] building dek-preflight (linux/${ARCH}) from ${API_DIR}" >&2
( cd "$API_DIR" && CGO_ENABLED=0 GOOS=linux GOARCH="$ARCH" \
    go build -trimpath -o "$BINARY" ./cmd/dek-preflight/ )

echo "[preflight] starting ephemeral runner ${POD} in ${KUBE_CONTEXT}/${NAMESPACE}" >&2
kubectl --context "$KUBE_CONTEXT" run "$POD" -n "$NAMESPACE" \
  --image="$RUNNER_IMAGE" --restart=Never --quiet \
  --overrides="$(cat <<JSON
{"spec":{"restartPolicy":"Never","containers":[{"name":"preflight","image":"${RUNNER_IMAGE}","command":["sleep","900"],
"env":[
{"name":"MG_DB_HOST","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"host"}}},
{"name":"MG_DB_PORT","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"port"}}},
{"name":"MG_DB_USER","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"username"}}},
{"name":"MG_DB_PASSWORD","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"password"}}},
{"name":"MG_DB_NAME","valueFrom":{"secretKeyRef":{"name":"${DB_SECRET}","key":"dbname"}}},
{"name":"MG_CRYPTO_DEK","valueFrom":{"secretKeyRef":{"name":"${INT_SECRET}","key":"crypto-data-key"}}},
{"name":"MG_JWT_PRIVATE_KEY_PEM","valueFrom":{"secretKeyRef":{"name":"${INT_SECRET}","key":"jwt-private-key-pem"}}}
]}]}}
JSON
)" >/dev/null

kubectl --context "$KUBE_CONTEXT" wait --for=condition=Ready \
  "pod/$POD" -n "$NAMESPACE" --timeout=120s >/dev/null

kubectl --context "$KUBE_CONTEXT" cp "$BINARY" "${NAMESPACE}/${POD}:/tmp/dek-preflight" >/dev/null 2>&1
kubectl --context "$KUBE_CONTEXT" exec -n "$NAMESPACE" "$POD" -- chmod +x /tmp/dek-preflight

set +e
kubectl --context "$KUBE_CONTEXT" exec -n "$NAMESPACE" "$POD" -- \
  /tmp/dek-preflight -env "$ENVIRONMENT" -json /tmp/report.json
STATUS=$?
set -e

if [[ -n "$OUT_JSON" ]]; then
  kubectl --context "$KUBE_CONTEXT" exec -n "$NAMESPACE" "$POD" -- \
    cat /tmp/report.json > "$OUT_JSON"
  echo "[preflight] report written to ${OUT_JSON}" >&2
fi

exit "$STATUS"
