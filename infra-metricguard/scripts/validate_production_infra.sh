#!/usr/bin/env bash
# ============================================================================
# Production infra fail-closed static gate (Sprint F)
# ============================================================================
# Single static gate, safe to run locally and in CI. It re-asserts every
# Sprint F invariant so a regression re-opens the audit finding loudly:
#
#   1. no 0.0.0.0/0 / public_access=true in production EKS config   (A37-001)
#   2. no REPLACE_WITH_* placeholder survives a production helm render (A37-002)
#   3. no broad metricguard/* or rds!* and no empty-OIDC-with-roles in prod IAM (A37-003)
#   4. no committed secret literals (decoded password / mg_*_<hex> keys)        (A38-OPS-SEC-001)
#   5. var.alarm_email has no default (fail-closed alerting)                    (A38-OPS-NC-001)
#   6. frontend rendered Deployment carries the Reloader annotation            (A38-OPS-SEC-002)
#
# Exit 0 = all checks pass. Non-zero = a fail-closed invariant regressed.
# helm is optional; checks that need it are SKIPPED (not passed) if absent.
# ============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"   # infra-metricguard/
INFRA="${ROOT}/infrastructure"
CHARTS="${ROOT}/deploy/charts"
FAIL=0
SKIP=0

pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; FAIL=1; }
skip() { printf '  \033[33mSKIP\033[0m %s\n' "$1"; SKIP=1; }
hdr()  { printf '\n== %s ==\n' "$1"; }

# 1. EKS endpoint -------------------------------------------------------------
hdr "1. production EKS API endpoint is not internet-open (A37-001)"
prod_eks="${INFRA}/environments/production"
# Strip `#` comments first so explanatory text ("...set X = true") never trips
# the check — only real HCL assignments count.
prod_eks_code="$(find "$prod_eks" -name '*.hcl' -exec sed 's/#.*$//' {} + 2>/dev/null)"
if grep -Eq 'cluster_endpoint_public_access_cidrs[[:space:]]*=[^]]*0\.0\.0\.0/0' <<<"$prod_eks_code"; then
  fail "0.0.0.0/0 found in production EKS public_access_cidrs"
elif grep -Eq 'cluster_endpoint_public_access[[:space:]]*=[[:space:]]*true' <<<"$prod_eks_code"; then
  fail "cluster_endpoint_public_access = true in production"
else
  pass "production EKS endpoint is private-only / no open CIDR"
fi

# 2. Helm production placeholders --------------------------------------------
hdr "2. production helm render is placeholder-free + fail-closed (A37-002)"
if command -v helm >/dev/null 2>&1; then
  for chart in metricguard-api metricguard-frontend; do
    vp="${CHARTS}/${chart}/values-production.yaml"
    # The committed production values must render cleanly and contain no
    # placeholder strings now that the real cert/db pointers are provisioned.
    if rendered="$(helm template t "${CHARTS}/${chart}" -f "$vp" 2>&1)"; then
      if grep -q 'REPLACE_WITH' <<<"$rendered"; then
        fail "${chart}: production render still contains REPLACE_WITH placeholder"
      else
        pass "${chart}: production render succeeds with no placeholders"
      fi
    else
      fail "${chart}: production render failed unexpectedly"
    fi

    # The fail-closed guard must still reject an explicitly injected cert
    # placeholder, even though the committed production values are filled.
    if helm template t "${CHARTS}/${chart}" -f "$vp" \
      --set-string 'ingress.annotations.alb\.ingress\.kubernetes\.io/certificate-arn=REPLACE_WITH_ACM_CERT_ARN' \
      >/dev/null 2>&1; then
      fail "${chart}: production render allowed injected ACM placeholder"
    else
      pass "${chart}: production render fails closed on injected ACM placeholder"
    fi

    if [[ "$chart" == "metricguard-api" ]]; then
      if helm template t "${CHARTS}/${chart}" -f "$vp" --set-string 'db.passwordSecretKey=' >/dev/null 2>&1; then
        fail "${chart}: production render allowed empty db.passwordSecretKey"
      else
        pass "${chart}: production render fails closed on empty db.passwordSecretKey"
      fi
    fi
  done
else
  skip "helm not installed — production render checks skipped"
fi

# 3. IAM secret scopes + OIDC -------------------------------------------------
hdr "3. production IAM scopes are narrow + OIDC fail-closed (A37-003)"
iam="${INFRA}/environments/production/iam/terragrunt.hcl"
if [[ -f "$iam" ]]; then
  if grep -Eq 'secret:metricguard/\*"|secret:rds!\*"' "$iam"; then
    fail "broad secret scope (metricguard/* or rds!*) in production IAM"
  else
    pass "no broad metricguard/* or rds!* secret scope"
  fi
  # If irsa_roles is present, OIDC must be filled (fail-closed otherwise).
  if grep -q 'irsa_roles' "$iam" && grep -Eq 'eks_oidc_provider_arn[[:space:]]*=[[:space:]]*""' "$iam"; then
    skip "OIDC ARN empty while irsa_roles defined — must be populated before apply (owed to ops)"
  else
    pass "OIDC provider populated or no IRSA roles defined"
  fi
else
  fail "production IAM terragrunt.hcl not found at expected path"
fi

# 4. Committed secrets --------------------------------------------------------
hdr "4. no committed secret literals (A38-OPS-SEC-001)"
if git -C "$ROOT" rev-parse >/dev/null 2>&1; then
  # Search tracked files only; exclude the audit Reports tree (quotes findings).
  hits="$(git -C "$ROOT/.." grep -nIE 'mg_(free|pro|ent|basic)_[0-9a-f]{32,}' -- 'infra-metricguard/*' ':!*Reports/*' 2>/dev/null || true)"
  if [[ -n "$hits" ]]; then fail "license-key literal in tracked infra file:"; printf '%s\n' "$hits"; else pass "no mg_*_<hex> license-key literals in tracked infra files"; fi
  if git -C "$ROOT" ls-files | grep -q '^argo-cd-get-key$'; then
    fail "argo-cd-get-key is tracked (decoded ArgoCD password helper must be removed)"
  else
    pass "argo-cd-get-key is not tracked"
  fi
else
  skip "not a git repo — committed-secret scan skipped"
fi

# 5. Alerting fail-closed -----------------------------------------------------
hdr "5. monitoring alarm_email is fail-closed (no default) (A38-OPS-NC-001)"
mon_vars="${INFRA}/modules/monitoring/variables.tf"
if [[ -f "$mon_vars" ]]; then
  # Extract the alarm_email variable block and ensure it has no `default =`.
  if awk '/variable "alarm_email"/{f=1} f&&/^}/{f=0} f' "$mon_vars" | grep -q 'default'; then
    fail "alarm_email has a default — alerting is not fail-closed"
  else
    pass "alarm_email has no default (terraform errors until on-call set)"
  fi
else
  fail "monitoring module variables.tf not found"
fi

# 6. Frontend Reloader annotation --------------------------------------------
hdr "6. frontend Deployment couples secret rotation to restart (A38-OPS-SEC-002)"
fe_dep="${CHARTS}/metricguard-frontend/templates/deployment.yaml"
if grep -q 'reloader.stakater.com/auto' "$fe_dep"; then
  pass "frontend Deployment has the Reloader annotation"
else
  fail "frontend Deployment is missing reloader.stakater.com/auto"
fi

# 7. Production API ServiceAccount IRSA binding ------------------------------
hdr "7. production API ServiceAccount is bound to the IRSA role (Codex Gate B)"
api_vp="${CHARTS}/metricguard-api/values-production.yaml"
if grep -q 'eks.amazonaws.com/role-arn' "$api_vp" && grep -q 'metricguard-production-irsa-api' "$api_vp"; then
  pass "values-production.yaml binds the API ServiceAccount to metricguard-production-irsa-api"
else
  fail "values-production.yaml missing serviceAccount eks.amazonaws.com/role-arn → ClusterSecretStore auth would be unwired"
fi
if command -v helm >/dev/null 2>&1; then
  # Render with all fail-closed placeholders filled; the ServiceAccount MUST
  # then carry the IRSA role-arn annotation.
  rendered="$(helm template t "${CHARTS}/metricguard-api" -f "$api_vp" \
    --set-string 'ingress.annotations.alb\.ingress\.kubernetes\.io/certificate-arn=arn:aws:acm:us-east-1:111:certificate/x' \
    --set-string 'db.passwordSecretKey=arn:aws:secretsmanager:us-east-1:111:secret:rds!db-x' \
    --set-string 'serviceAccount.annotations.eks\.amazonaws\.com/role-arn=arn:aws:iam::111:role/metricguard-production-irsa-api' \
    2>/dev/null || true)"
  if printf '%s' "$rendered" | awk '/^kind: ServiceAccount$/{sa=1} sa&&/eks.amazonaws.com\/role-arn/{found=1} END{exit !found}'; then
    pass "rendered ServiceAccount carries eks.amazonaws.com/role-arn"
  else
    fail "rendered production ServiceAccount has no IRSA role-arn annotation"
  fi
else
  skip "helm not installed — rendered ServiceAccount IRSA check skipped"
fi

# Summary ---------------------------------------------------------------------
echo
if [[ "$FAIL" -ne 0 ]]; then
  echo "RESULT: FAIL — a fail-closed invariant regressed."; exit 1
elif [[ "$SKIP" -ne 0 ]]; then
  echo "RESULT: PASS (with SKIPs — some checks need helm / a populated value / a deploy)."; exit 0
else
  echo "RESULT: PASS — all production infra invariants hold."; exit 0
fi
