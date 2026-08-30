#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — R956 Phase 3 dedicated TS canary (MG-TS-016/017 span-attr)
#
# Validates the Phase 3 Workstream-1 OTel trace span-attribute proof
# (FpProofKind.OTEL_TS_SPAN_ATTRIBUTE_TRACE_SINK).  Target repos carry the
# active MG-TS-016/017 `span.setAttribute(...)` rows the proof is designed
# to recover to NOISE, plus `highlight` as the CONFIRMED-TP guard check
# (highlight sdk/highlight-cloudflare/src/sdk.ts:300 imports
# @opentelemetry/sdk-metrics → the proof must DECLINE → row stays TD/NR).
#
# Method (mirror the Phase C Go canary): two runs, SAME pinned repo commits,
# ONLY the engine differs.
#   * BASELINE  = round956-merged engine (f15c20106) — already on S3 /
#                 Reports/scans/round956-f15c20106-merged/.
#   * CANDIDATE = this run, pinned to the Phase 3 engine SHA via
#                 MG_SCAN_BRANCH=<phase3 commit> (Yossi commits/pushes Phase 3
#                 first; pin that SHA here — see SET-BEFORE-LAUNCH below).
#   * Score = round_diff(baseline, candidate): TD→NOISE + NR→NOISE on
#     MG-TS-016/017 span-attr rows = corpus_fp_eliminated_count.
#   * Gate: scripts/audit/check_tp_ledger_regressions.py regressions=0; and
#     highlight setAttribute:300 stays TD/NR (NEVER NOISE).
#
# us-east-1 capacity lesson (carried from Phase C): c7g.16xlarge SPOT in
# us-east-1a hits InsufficientInstanceCapacity. Use ON-DEMAND + a non-1a
# subnet; c7g.8xlarge is ample for one TS repo per shard.
#
# Usage: bash scripts/ec2/open_ec2_ts_canary_phase_3.sh round958-ts-canary-phase3-$(date +%Y%m%d-%H%M)
#        (set MG_SCAN_BRANCH=<phase3 commit SHA> first — see below)
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

# ════════════════════════════════════════════════════════════════════
#  SET-BEFORE-LAUNCH (Yossi):
#  1. Commit + push the Phase 3 engine changes to a SHA.
#  2. export MG_SCAN_BRANCH=<that-SHA>   (UserData clones main + checks it out)
#     — if left as 'main', the canary scans whatever main HEAD is, which may
#       include unrelated parallel-session commits. PIN THE SHA.
# ════════════════════════════════════════════════════════════════════

INSTANCE_TYPE="c7g.8xlarge"            # 32 vCPU, 64GB ARM64 — ample for 1 TS repo
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000002"   # metricguard-staging-public-us-east-1b (1a capacity-short)
REGION="us-east-1"
NUM_SHARDS=7                            # R956 Phase 3 TS canary — 1 repo/shard
WORKERS=30
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"

ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent default)." >&2
  echo "  e.g.: bash $0 round958-ts-canary-phase3-\$(date +%Y%m%d-%H%M)" >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-main}"
if [ "${BRANCH}" = "main" ]; then
  echo "WARNING: MG_SCAN_BRANCH=main (not pinned to the Phase 3 commit SHA)." >&2
  echo "  The canary should pin the exact Phase 3 engine SHA so the only" >&2
  echo "  variable vs the round956 baseline is the engine. Ctrl-C to abort." >&2
  sleep 5
fi
SCAN_TIMEOUT=14400
DISK_SIZE=200                           # TS repos are smaller than the Go monorepos
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-300}"
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=10000
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

# ──────────────────────────────────────────────────────────────────
# 7 TS canary repos — active MG-TS-016/017 span-attribute rows
# (deepeval/langfuse/mlflow/opentelemetry-demo/opentelemetry-js-contrib/
# trigger.dev per round956 corpus) + highlight (confirmed-TP guard check).
# ──────────────────────────────────────────────────────────────────
REPOS=(
  "https://github.com/confident-ai/deepeval.git"
  "https://github.com/langfuse/langfuse.git"
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/open-telemetry/opentelemetry-demo.git"
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"
  "https://github.com/triggerdotdev/trigger.dev.git"
  "https://github.com/highlight/highlight.git"
)
# Pin each repo to its round956 commit (local clone HEAD = round956 pin) so
# the only variable vs round956-merged is the engine.
REPO_PIN_SHAS_SPEC=(
  "deepeval=80cedf2e0352"
  "langfuse=9b0c6ab7a095"
  "mlflow=fd63bd948c1e"
  "opentelemetry-demo=36e2ce4d2111"
  "opentelemetry-js-contrib=4e52a9053029"
  "trigger.dev=034058bce1d1"
  "highlight=7a297b5fea42"
)

COLLISION_NAMES=""   # no basename collisions in this 7-repo set

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZES=(1 1 1 1 1 1 1)
SHARD_STARTS=(0 1 2 3 4 5 6)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R956 Phase 3 — TS canary (MG-TS-016/017 span-attr)"
echo "  Launcher commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  Engine pin (MG_SCAN_BRANCH): ${BRANCH}"
echo "  ${TOTAL_REPOS} repos × 1/shard = ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} ON-DEMAND (us-east-1b)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Baseline to diff against: round956-f15c20106-merged"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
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
if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  echo "Creating security group in VPC $VPC_ID..."
  SG_ID=$(aws ec2 create-security-group --group-name metricguard-benchmark \
    --description "MetricGuard benchmark SSH access" --vpc-id "$VPC_ID" \
    --region "$REGION" --query 'GroupId' --output text)
  aws ec2 authorize-security-group-ingress --group-id "$SG_ID" \
    --protocol tcp --port 22 --cidr 0.0.0.0/0 --region "$REGION"
fi
echo "Security Group: $SG_ID"

PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")
echo "IAM Profile: $PROFILE_ARN"
echo ""
fi

# ──────────────────────────────────────────────────────────────────
# Launch shards (ON-DEMAND — no --instance-market-options)
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS
declare -a FAILED_SHARDS

for SHARD in $(seq 1 $NUM_SHARDS); do
  idx=$(( SHARD - 1 ))
  START_IDX=${SHARD_STARTS[$idx]}
  END_IDX=$(( START_IDX + SHARD_SIZES[$idx] ))
  SHARD_COUNT=${SHARD_SIZES[$idx]}

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Shard S${SHARD}: repo ${START_IDX} (${SHARD_COUNT} repo)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-phase3.log 2>&1
set -x
shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

echo "=== MetricGuard ${ROUND} — Phase 3 TS canary Shard S${SHARD}/${NUM_SHARDS} ==="
echo "Engine pin: ${BRANCH}"

dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true

curl -sSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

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
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || { echo "ERROR: TS SSA npm ci failed"; exit 1; }
npm run build --silent || { echo "ERROR: TS SSA build failed"; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || { echo "ERROR: generated TS SSA JavaScript differs from the pinned commit"; exit 1; }
cd /opt/MetricGuard
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard
cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1 MG_JAVA_AUTO_RESOLVE_DEPS=1
echo "=== Engine ready: \$(metricguard --version) ==="

SHARD_REPOS=(
${SHARD_REPO_LIST})
declare -A REPO_PIN_SHAS=(
  [deepeval]=80cedf2e0352
  [langfuse]=9b0c6ab7a095
  [mlflow]=fd63bd948c1e
  [opentelemetry-demo]=36e2ce4d2111
  [opentelemetry-js-contrib]=4e52a9053029
  [trigger.dev]=034058bce1d1
  [highlight]=7a297b5fea42
)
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

echo "=== Starting Phase 3 TS canary shard S${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color MG_JAVA_AUTO_RESOLVE_DEPS=1 MG_JAVA_MAVEN_TIMEOUT=2400 && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -qfc 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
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
aws s3 cp /var/log/metricguard-shard-S${SHARD}-phase3.log ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/shard-S${SHARD}.log --region ${REGION}
[ -f /tmp/repo_shas.json ] && aws s3 cp /tmp/repo_shas.json ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/repo_shas.json --region ${REGION}
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}
echo "=== Phase 3 TS canary Shard S${SHARD} COMPLETE — shutting down ==="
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
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-ts-canary-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=r956-phase3-ts-canary}]" \
    --query 'Instances[0].InstanceId' --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID"); echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"; FAILED_SHARDS+=("$SHARD")
  fi
  sleep 2
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All Phase 3 TS user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "================================================================"
echo "  R956 Phase 3 TS canary — ${NUM_SHARDS} shards ON-DEMAND"
echo "  Cost: ~\$1.16/hr/shard × ${NUM_SHARDS} ≈ small; ~30-60m wall expected"
echo "================================================================"
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE   (expect ${NUM_SHARDS})"
echo "Pull:        aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}"
echo "Score:       round_diff(round956-f15c20106-merged, ${ROUND}) on MG-TS-016/017 span-attr (TD/NR->NOISE)"
echo "Ledger gate: .venv/bin/python scripts/audit/check_tp_ledger_regressions.py --diff <diff.jsonl> --ledger Reports/audits/tp_confirmed_per_repo/repos/   # regressions=0"
echo "Guard check: highlight sdk/highlight-cloudflare/src/sdk.ts:300 MUST stay TD/NR (never NOISE)"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
