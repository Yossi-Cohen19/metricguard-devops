#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — R956 Phase 4 M2+M3 combined SPOT canary
#
# Validates the M2 (Go SSA) + M3 (Python) confirmed-FP graduations on a fresh
# full scan, diffed against the existing round956-f15c20106-merged baseline
# (already on S3 / Reports/scans/round956-f15c20106-merged/).  ONE candidate
# run; the baseline is the stale f15c20106 scan we diff against.
#
#   CANDIDATE engine = MG_SCAN_BRANCH=<final M2+M3 tip SHA> (PIN IT — see below).
#   Score = round_diff(round956-f15c20106-merged, <ROUND>):
#     * MG-GO-SSA-PARAM/FIELD TD/NR->NOISE  = M2 (otel-go semconv facade 282 +
#       openfga serviceName single-writer-const).
#     * MG-PY-001/MG-PY-DFA-006 TD/NR->NOISE = M3 (dd-trace ci_visibility 52 +
#       BentoML service_version 15 + numpy f2py 5 + mlflow set_tag 8).
#   Gate: scripts/audit/check_tp_ledger_regressions.py regressions=0.
#
# TP/protected GUARDS (MUST stay TD/NR, never NOISE):
#   * posthog  team_id  (CLAUDE.md protected control)
#   * sentry   org_id / project_id (per-entity tag policy)
#   * coredns  WithServer namespace / host / verb (r955 cross-auditor HIDDEN_TP)
#
# SPOT (Yossi 2026-06-17): SPOT not on-demand.  c7g.8xlarge SPOT in a non-1a
# subnet (us-east-1b) avoids the 1a InsufficientInstanceCapacity lesson.  On
# spot reclaim a shard simply re-launches; wait 3 min after any terminate
# before relaunching (spot-quota release).
#
# Usage: export MG_SCAN_BRANCH=<final-tip-SHA>
#        bash scripts/ec2/open_ec2_m2_m3_canary.sh round960-m2m3-canary-$(date +%Y%m%d-%H%M)
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

if [ "$#" -gt 1 ]; then
  echo "ERROR: launcher accepts exactly one optional round argument." >&2
  exit 2
fi

INSTANCE_TYPE="c7g.8xlarge"            # 32 vCPU, 64GB ARM64
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000002"   # metricguard-staging-public-us-east-1b
REGION="us-east-1"
WORKERS=30
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"

ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent default)." >&2
  echo "  e.g.: bash $0 round960-m2m3-canary-\$(date +%Y%m%d-%H%M)" >&2
  exit 2
fi
if ! [[ "${ROUND}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: round name contains unsupported characters." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-}"
if ! [[ "${BRANCH}" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: MG_SCAN_BRANCH must be a full 40-hex commit SHA." >&2
  exit 2
fi
BRANCH="$(printf '%s' "${BRANCH}" | tr 'A-F' 'a-f')"
SCAN_TIMEOUT=14400
DISK_SIZE=300
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-300}"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=10000
if ! [[ "$INSTANCE_MAX_MINUTES" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: MG_INSTANCE_MAX_MINUTES must be a positive decimal integer." >&2
  exit 2
fi
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

# Target repos (carry the demoted rows) + TP/protected guards.
REPOS=(
  "https://github.com/open-telemetry/opentelemetry-go.git"   # M2 facade 282
  "https://github.com/openfga/openfga.git"                   # M2 serviceName 38
  "https://github.com/DataDog/dd-trace-py.git"               # M3 ci_visibility 52
  "https://github.com/bentoml/BentoML.git"                   # M3 service_version 15
  "https://github.com/numpy/numpy.git"                       # M3 f2py 5
  "https://github.com/mlflow/mlflow.git"                     # M3 mlflow set_tag 8
  "https://github.com/PostHog/posthog.git"                   # GUARD team_id
  "https://github.com/getsentry/sentry.git"                  # GUARD org_id/project_id
  "https://github.com/coredns/coredns.git"                   # GUARD WithServer namespace/host
)
REPO_PIN_SHAS_SPEC=(
  "opentelemetry-go=928d4f3726bf"
  "openfga=0c759472cb19"
  "dd-trace-py=33e26579b175"
  "BentoML=73c4dbead99b"
  "numpy=dd1d678cae2f"
  "mlflow=fd63bd948c1e"
  "posthog=51160a45dc99"
  "sentry=a0c427a8cf8e"
  "coredns=d35a94f05a5f"
)

TOTAL_REPOS=${#REPOS[@]}
NUM_SHARDS=${TOTAL_REPOS}

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R956 Phase 4 — M2+M3 combined SPOT canary"
echo "  Launcher commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  Engine pin (MG_SCAN_BRANCH): ${BRANCH}"
echo "  ${TOTAL_REPOS} repos × 1/shard = ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} SPOT (us-east-1b)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Baseline to diff against: round956-f15c20106-merged"
echo "================================================================"
echo ""

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
  VPC_ID="validation-only"
  SG_ID="validation-only"
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
else
AMI_ID=$(aws ec2 describe-images --region "$REGION" --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' --output text)
echo "AMI (ARM64): $AMI_ID"

VPC_ID=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' --output text)
echo "VPC: $VPC_ID"

SG_ID=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null)
echo "Security Group: $SG_ID"

PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")
echo "IAM Profile: $PROFILE_ARN"
echo ""
fi

declare -a INSTANCE_IDS
declare -a FAILED_SHARDS

if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
ROUND_EXISTING=$(aws s3 ls "${S3_BUCKET}/${ROUND}/" --recursive --region "$REGION" 2>&1)
ROUND_RC=$?
if [ "$ROUND_RC" -ne 0 ]; then
  echo "ERROR: unable to verify fresh S3 target ${S3_BUCKET}/${ROUND}/: ${ROUND_EXISTING}" >&2
  exit 2
fi
if [ -n "$ROUND_EXISTING" ]; then
  echo "ERROR: canary round root is not empty: ${S3_BUCKET}/${ROUND}/; choose a fresh round." >&2
  exit 2
fi
for SHARD in $(seq 1 "$NUM_SHARDS"); do
  PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
  EXISTING=$(aws s3 ls "${PREFIX}/" --recursive --region "$REGION" 2>&1)
  RC=$?
  if [ "$RC" -ne 0 ]; then
    echo "ERROR: unable to verify fresh S3 target ${PREFIX}/: ${EXISTING}" >&2
    exit 2
  fi
  if [ -n "$EXISTING" ]; then
    echo "ERROR: canary target is not empty: ${PREFIX}/; choose a fresh round." >&2
    exit 2
  fi
done
fi

for SHARD in $(seq 1 $NUM_SHARDS); do
  idx=$(( SHARD - 1 ))
  REPO_URL="${REPOS[$idx]}"
  echo "Shard S${SHARD}: ${REPO_URL}"

  # Build the per-shard pin map literal.
  PIN_MAP=""
  for spec in "${REPO_PIN_SHAS_SPEC[@]}"; do
    PIN_MAP="${PIN_MAP}  [${spec%%=*}]=${spec##*=}"$'\n'
  done

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-m2m3.log 2>&1
set -euo pipefail
set -x
SHARD_PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
FAILURE_REASON="bootstrap_or_upload_failure"
m2m3_exit() {
  rc=\$?
  trap - EXIT
  [ "\$rc" -ne 0 ] || return
  set +e
  kill "\${WATCHDOG_PID:-}" 2>/dev/null || true
  shutdown -c 2>/dev/null || true
  printf 'SHARD_S${SHARD}_FAILED reason=%s exit=%s expected=1 requested_engine=${BRANCH} engine=%s\n' \
    "\$FAILURE_REASON" "\$rc" "\${HEAD_SHA:-unverified}" > /tmp/shard_failed
  aws s3 cp /tmp/shard_failed "\${SHARD_PREFIX}/_FAILED" --region ${REGION} || true
  aws s3 cp /var/log/metricguard-shard-S${SHARD}-m2m3.log \
    "\${SHARD_PREFIX}/shard-S${SHARD}.log" --region ${REGION} || true
  shutdown -h now || true
}
trap m2m3_exit EXIT
shutdown -h +$(( ${INSTANCE_MAX_MINUTES} + 2 )) "MetricGuard watchdog backstop" || true
(
  sleep $(( ${INSTANCE_MAX_MINUTES} * 60 ))
  touch /tmp/mg_m2m3_watchdog_fired
  printf 'SHARD_S${SHARD}_FAILED reason=watchdog_timeout exit=124 expected=1 requested_engine=${BRANCH} engine=unverified\n' > /tmp/shard_failed
  aws s3 cp /tmp/shard_failed "\${SHARD_PREFIX}/_FAILED" --region ${REGION} || true
  /sbin/shutdown -h now || true
  sleep 120
  halt -f
) &
WATCHDOG_PID=\$!

echo "=== MetricGuard ${ROUND} — M2+M3 canary Shard S${SHARD}/${NUM_SHARDS} ==="
echo "Engine pin: ${BRANCH}"

dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true

curl -sSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go

REGION="us-east-1"
set +x
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*
cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
git clone -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
  "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
cd MetricGuard || { echo "ERROR: cd MetricGuard failed"; exit 1; }
git checkout --detach "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
HEAD_SHA=\$(git rev-parse HEAD)
HEAD_SHA_NORMALIZED=\$(printf '%s' "\$HEAD_SHA" | tr 'A-F' 'a-f')
if [ "\$HEAD_SHA_NORMALIZED" != "${BRANCH}" ]; then
  echo "ERROR: checked-out HEAD \$HEAD_SHA does not match ${BRANCH}"
  exit 1
fi
echo "=== MetricGuard HEAD verified at \${HEAD_SHA} ==="
unset GH_TOKEN GH_AUTH
set -x
[ "\$(pwd)" = "/opt/MetricGuard" ] || { echo "ERROR: expected CWD=/opt/MetricGuard"; exit 1; }

python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .

export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer
rm -f mg-go-ssa
go build -o mg-go-ssa . 2>&1 || { echo "ERROR: Go SSA build failed"; exit 1; }
[ -x mg-go-ssa ] && [ -s mg-go-ssa ] || { echo "ERROR: fresh Go SSA binary missing"; exit 1; }
cd /opt/MetricGuard

# Build the exact generated TypeScript SSA engine pinned by the commit.
cd metricguard/scanners/deep_scan/typescript
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || { echo "ERROR: TS SSA npm ci failed"; exit 1; }
npm run build --silent || { echo "ERROR: TS SSA build failed"; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || { echo "ERROR: generated TS SSA JavaScript differs from the pinned commit"; exit 1; }
[ -s mg-ts-taint.js ] || { echo "ERROR: generated TS SSA entrypoint missing"; exit 1; }
TS_SSA_SHA=\$(sha256sum mg-ts-taint.js | awk '{print \$1}')
printf '{"engine_source":"%s","ts_js_sha256":"%s"}\n' \
  "\$HEAD_SHA" "\$TS_SSA_SHA" > /tmp/ts_ssa_build_provenance.json
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
echo "=== Engine ready: \$(metricguard --version) ==="

SHARD_REPOS=(
  "${REPO_URL}")
declare -A REPO_PIN_SHAS=(
${PIN_MAP})
REPOS_DIR="/opt/MetricGuard/repos"; mkdir -p "\$REPOS_DIR"
SHAS_FILE=/tmp/repo_shas.json; echo "{" > "\$SHAS_FILE"; shas_first=1
for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)
  dest="\$REPOS_DIR/\$name"
  if [ ! -d "\$dest/.git" ]; then
    echo "[CLONE] \$name ..."
    git clone "\$url" "\$dest" || { echo "[FAIL] \$name clone"; exit 1; }
    pin="\${REPO_PIN_SHAS[\$name]:-}"
    [ -n "\$pin" ] || { echo "[FAIL] missing source pin for \$name"; exit 1; }
    git -C "\$dest" checkout -q "\$pin" || { echo "[FAIL] \$name checkout \$pin"; exit 1; }
    actual_pin=\$(git -C "\$dest" rev-parse HEAD)
    printf '%s\n' "\$actual_pin" | grep -q "^\$pin" \
      || { echo "[FAIL] \$name HEAD \$actual_pin does not match pin \$pin"; exit 1; }
    echo "[PIN] \$name @ \$actual_pin"
  fi
  if [ -d "\$dest/.git" ]; then
    sha=\$(git -C "\$dest" rev-parse HEAD 2>/dev/null || echo "unknown")
    [ "\$shas_first" -eq 1 ] && shas_first=0 || echo "," >> "\$SHAS_FILE"
    printf '  "%s": "%s"' "\$name" "\$sha" >> "\$SHAS_FILE"
  fi
done
echo "" >> "\$SHAS_FILE"; echo "}" >> "\$SHAS_FILE"
chown -R ec2-user:ec2-user /opt/MetricGuard

echo "=== Starting M2+M3 canary shard S${SHARD} scan ==="
set +e
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -q -e -f -c 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
set -e
echo "=== Scan exit: \${SCAN_EXIT} ==="

REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(find "\${REPORT_DIR}" -maxdepth 1 -name 'mg_*_executive.md' 2>/dev/null | wc -l)
set +e
TS_HEALTH_RESULT=\$(python3 scripts/ec2/validate_ts_ssa_shard_health.py "\${REPORT_DIR}" 1)
TS_HEALTH_EXIT=\$?
set -e
echo "=== Reports: executive=\${REPORT_COUNT} expected=1 ==="
echo "=== TypeScript SSA health: \${TS_HEALTH_RESULT} ==="
if [ "\${SCAN_EXIT}" -eq 0 ] && \
   [ "\${REPORT_COUNT}" -eq 1 ] && [ "\${TS_HEALTH_EXIT}" -eq 0 ]; then
  kill "\${WATCHDOG_PID}" 2>/dev/null || true
  wait "\${WATCHDOG_PID}" 2>/dev/null || true
  shutdown -c 2>/dev/null || true
  [ ! -e /tmp/mg_m2m3_watchdog_fired ] || { FAILURE_REASON="watchdog_timeout"; exit 124; }
  aws s3 rm "\${SHARD_PREFIX}/" --recursive --region ${REGION} || exit 1
  aws s3 sync "\${REPORT_DIR}/" "\${SHARD_PREFIX}/" --exclude "oss_round*/*" --region ${REGION} || exit 1
  printf 'SHARD_S${SHARD}_COMPLETE reports=1 expected=1 ts_health=healthy engine=%s\n' \
    "\${HEAD_SHA}" > /tmp/shard_done
  aws s3 cp /var/log/metricguard-shard-S${SHARD}-m2m3.log \
    "\${SHARD_PREFIX}/shard-S${SHARD}.log" --region ${REGION} || exit 1
  [ -s /tmp/repo_shas.json ] || { echo "ERROR: source provenance is missing"; exit 1; }
  aws s3 cp /tmp/repo_shas.json "\${SHARD_PREFIX}/repo_shas.json" --region ${REGION} || exit 1
  aws s3 cp /tmp/ts_ssa_build_provenance.json \
    "\${SHARD_PREFIX}/ts_ssa_build_provenance.json" --region ${REGION} || exit 1
  aws s3 cp /tmp/shard_done "\${SHARD_PREFIX}/_DONE" --region ${REGION} || exit 1
else
  FAILURE_REASON="scan_or_ts_health_failed reports=\${REPORT_COUNT} exit=\${SCAN_EXIT} ts_health=\${TS_HEALTH_RESULT}"
  exit 1
fi
echo "=== M2+M3 canary Shard S${SHARD} finished — shutting down ==="
trap - EXIT
shutdown -h now
USERDATA_EOF
)

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
    echo "ERROR: shard S${SHARD} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget (${USER_DATA_BYTES})." >&2
    exit 2
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    continue
  fi

  INSTANCE_ID=$(aws ec2 run-instances --region "$REGION" --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" --key-name "$KEY_NAME" --security-group-ids "$SG_ID" \
    --subnet-id "$SUBNET_ID" --associate-public-ip-address \
    --instance-market-options 'MarketType=spot,SpotOptions={SpotInstanceType=one-time,InstanceInterruptionBehavior=terminate}' \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-m2m3-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=r956-phase4-m2m3-canary}]" \
    --query 'Instances[0].InstanceId' --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID"); echo "  Launched (SPOT): $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"; FAILED_SHARDS+=("$SHARD")
  fi
  sleep 2
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All M2+M3 user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "================================================================"
echo "  R956 Phase 4 M2+M3 canary — ${NUM_SHARDS} shards SPOT"
echo "================================================================"
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE   (expect ${NUM_SHARDS})"
echo "Pull:        aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}"
echo "Score M2:    round_diff(round956-f15c20106-merged, ${ROUND}) MG-GO-SSA-PARAM/FIELD TD/NR->NOISE (otel-go facade + openfga serviceName)"
echo "Score M3:    round_diff(round956-f15c20106-merged, ${ROUND}) MG-PY-001/MG-PY-DFA-006 TD/NR->NOISE (dd-trace + bento + numpy f2py + mlflow)"
echo "Ledger gate: .venv/bin/python scripts/audit/check_tp_ledger_regressions.py --diff <diff.jsonl> --ledger Reports/audits/tp_confirmed_per_repo/repos/   # regressions=0"
echo "Guards:      posthog team_id / sentry org_id / coredns WithServer namespace MUST stay TD/NR (never NOISE)"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
