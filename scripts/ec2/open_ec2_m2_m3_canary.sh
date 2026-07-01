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
BRANCH="${MG_SCAN_BRANCH:-main}"
if [ "${BRANCH}" = "main" ]; then
  echo "WARNING: MG_SCAN_BRANCH=main (not pinned to the M2+M3 tip SHA)." >&2
  echo "  Pin the exact final-tip SHA so the only variable vs the round956" >&2
  echo "  baseline is the engine. Ctrl-C to abort." >&2
  sleep 5
fi
SCAN_TIMEOUT=14400
DISK_SIZE=300
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-300}"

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

declare -a INSTANCE_IDS
declare -a FAILED_SHARDS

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
set -x
shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

echo "=== MetricGuard ${ROUND} — M2+M3 canary Shard S${SHARD}/${NUM_SHARDS} ==="
echo "Engine pin: ${BRANCH}"

dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true

curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go

REGION="us-east-1"
set +x
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*
cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
if [[ "${BRANCH}" =~ ^[a-f0-9]{7,40}$ ]]; then
  git clone -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed"; exit 1; }
  git checkout "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
else
  git clone --depth 1 --branch ${BRANCH} \\
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed"; exit 1; }
fi
HEAD_SHA=\$(git rev-parse HEAD); echo "=== MetricGuard HEAD at \${HEAD_SHA} ==="
unset GH_TOKEN GH_AUTH
set -x
[ "\$(pwd)" = "/opt/MetricGuard" ] || { echo "ERROR: expected CWD=/opt/MetricGuard"; exit 1; }

python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .

export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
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
    git clone "\$url" "\$dest" || echo "[FAIL] \$name clone"
    pin="\${REPO_PIN_SHAS[\$name]:-}"
    if [ -n "\$pin" ] && [ -d "\$dest/.git" ]; then
      git -C "\$dest" checkout -q "\$pin" || echo "[FAIL] \$name checkout \$pin"
      echo "[PIN] \$name @ \$pin"
    fi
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
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -qfc 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
echo "=== Scan exit: \${SCAN_EXIT} ==="

REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)
if [ "\${REPORT_COUNT}" -eq 0 ]; then
  for candidate in /opt/MetricGuard/Reports/oss_*/; do
    c=\$(ls "\${candidate}"mg_*.json 2>/dev/null | wc -l)
    if [ "\${c}" -gt 0 ]; then REPORT_DIR="\${candidate%/}"; REPORT_COUNT="\${c}"; break; fi
  done
fi
echo "=== Reports: \${REPORT_COUNT} in \${REPORT_DIR} ==="
if [ "\${REPORT_COUNT}" -gt 0 ]; then
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_S${SHARD}_COMPLETE reports=\${REPORT_COUNT} engine=\${HEAD_SHA}" > /tmp/shard_done
else
  echo "SHARD_S${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT}" > /tmp/shard_done
fi
aws s3 cp /var/log/metricguard-shard-S${SHARD}-m2m3.log ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/shard-S${SHARD}.log --region ${REGION}
[ -f /tmp/repo_shas.json ] && aws s3 cp /tmp/repo_shas.json ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/repo_shas.json --region ${REGION}
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}
echo "=== M2+M3 canary Shard S${SHARD} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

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
