#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — S28 Rescue Scan (round912)
#
# Background: round912's S28 (10 repos, indices 252-261 of the active-findings
# corpus) got stuck mid-scan for 1+ hour. Root cause: TS-SSA on PostHog (47
# tsconfigs, 7,877 TS/TSX files) was dispatching one Node subprocess at a time
# while 60+ cores sat idle. Commit 003ea95a parallelized per-project SSA
# dispatch across TS/Java/C# engines (env-overridable defaults of 4). This
# rescue script re-scans S28's 10 repos on 3 lighter shards using the new
# engine + a more aggressive MG_*_SSA_PROJECT_PARALLEL=8 to fully exploit
# c7g.16xlarge's 64 vCPU / 128 GB.
#
# Split (LPT-balanced — the two heavy anchors land in separate shards):
#   - Rescue R1 (3 repos) — ANCHOR posthog  + sanic + ratelimit
#   - Rescue R2 (3 repos) — ANCHOR quarkus + redash + unkey
#   - Rescue R3 (4 repos) — pmm + prometheus-operator + promptflow + vapor-queues
#
# Expected wall time per shard: ~10–20 min (down from S28's stuck 60+).
#
# Usage: bash scripts/ec2/open_ec2_s28_rescue_scan.sh [round_name]
# Default ROUND = round912-s28-rescue → uploads to
#   s3://metricguard-mega-scans-REDACTED/round912-s28-rescue/shard-R{1,2,3}/
# which does NOT collide with the original round912/shard-S28/ prefix.
#
# IMPORTANT — sidecar collision rule:
#   This script overwrites ~/.metricguard/current_scan with its own ROUND.
#   Do NOT launch alongside open_ec2_active_findings_scan.sh or
#   open_ec2_500_repo_corpus_scan.sh — wait for round912's S28 to terminate
#   (or terminate it manually) before running this.
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=3
WORKERS=62                     # 64 cores, 2 reserved for OS + SSA prescans
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-${MG_SCAN_ROUND:-round912-s28-rescue}}"
SCAN_TIMEOUT=14400             # 4 hours/repo
DISK_SIZE=400                  # 400GB — posthog (~437M) + quarkus + node_modules headroom

# Aggressive SSA parallelism: 64 cores split across at most 4 repos per shard,
# so we can push the inner per-project parallelism to 8 without saturating.
SSA_PARALLELISM=8

# ──────────────────────────────────────────────────────────────────
# S28's 10 repos, redistributed across 3 LPT-balanced rescue shards
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── R1 (3) — ANCHOR: posthog (TS monorepo, 47 tsconfigs) ─────────
  "https://github.com/PostHog/posthog.git"
  "https://github.com/sanic-org/sanic.git"
  "https://github.com/envoyproxy/ratelimit.git"

  # ── R2 (3) — ANCHOR: quarkus (Java multi-module Maven, large) ────
  "https://github.com/quarkusio/quarkus.git"
  "https://github.com/getredash/redash.git"
  "https://github.com/unkeyed/unkey.git"

  # ── R3 (4) — lighter mix (Go/Python/Swift, all medium-small) ─────
  "https://github.com/percona/pmm.git"
  "https://github.com/prometheus-operator/prometheus-operator.git"
  "https://github.com/microsoft/promptflow.git"
  "https://github.com/vapor/queues.git"
)

# Collision rule: 'queues' collides with potential other 'queues' repos —
# the clone step renames it to 'vapor-queues'. Inherited from the parent
# active-findings script's COLLISION_NAMES list.
COLLISION_NAMES="queues operator agent charts connect flux"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZES=(3 3 4)
SHARD_STARTS=(0 3 6)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard S28 Rescue Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (R1=3, R2=3, R3=4)"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | SSA parallelism: ${SSA_PARALLELISM}/engine"
echo "  Per-repo timeout: ${SCAN_TIMEOUT}s (4hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~10–25 min (longest = quarkus shard)"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites (same lookup pattern as parent scripts)
# ──────────────────────────────────────────────────────────────────
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI (ARM64): $AMI_ID"

VPC_ID=$(aws ec2 describe-subnets \
  --region "$REGION" \
  --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' \
  --output text)
echo "VPC: $VPC_ID"

SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)

if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  echo "Creating security group in VPC $VPC_ID..."
  SG_ID=$(aws ec2 create-security-group \
    --group-name metricguard-benchmark \
    --description "MetricGuard benchmark SSH access" \
    --vpc-id "$VPC_ID" \
    --region "$REGION" \
    --query 'GroupId' --output text)
  aws ec2 authorize-security-group-ingress \
    --group-id "$SG_ID" --protocol tcp --port 22 --cidr 0.0.0.0/0 --region "$REGION"
fi
echo "Security Group: $SG_ID"

PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")
echo "IAM Profile: $PROFILE_ARN"
echo ""

# ──────────────────────────────────────────────────────────────────
# Launch shards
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

  echo "Rescue R${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-R${SHARD}.log 2>&1
set -x

# Asia/Jerusalem TZ — match the parent scan scripts' env.
timedatectl set-timezone Asia/Jerusalem 2>/dev/null || \
  ln -sf /usr/share/zoneinfo/Asia/Jerusalem /etc/localtime || true
export TZ=Asia/Jerusalem

echo "=== MetricGuard ${ROUND} — S28 Rescue R${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Time: \$(date)"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"

# Install deps (AL2023 ARM64)
dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true
echo "=== dnf/yum install done ==="

# Install Go 1.26.1
curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
echo "Go: \$(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard from main — uses commit ${GIT_COMMIT} (parallelized SSA prescans).
REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

git config --global url."https://x-access-token:\${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .
echo "=== pip install done ==="

# Build Go SSA binary for Linux ARM64
export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript --silent 2>/dev/null || echo "WARN: npm install failed"
npx tsc --project tsconfig.json > /dev/null 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# Build C# SSA engine for Linux ARM64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="queues operator agent charts connect flux"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for rescue R${SHARD} ==="
for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)
  for collision in \$COLLISION_NAMES; do
    if [ "\$name" = "\$collision" ]; then
      org=\$(echo "\$url" | sed -E "s|.*github\.com/([^/]+)/.*|\1|")
      name="\${org}-\${collision}"
      break
    fi
  done
  dest="\$REPOS_DIR/\$name"
  if [ -d "\$dest/.git" ]; then
    echo "[SKIP] \$name"
    continue
  fi
  echo "[CLONE] \$name ..."
  git clone --depth 1 "\$url" "\$dest" || echo "[FAIL] \$name — clone failed"
done
echo "=== Repos cloned: \$(ls -d \$REPOS_DIR/*/ 2>/dev/null | wc -l) ==="
chown -R ec2-user:ec2-user /opt/MetricGuard

# ── Run scan ───────────────────────────────────────────────────────
# The aggressive MG_*_SSA_PROJECT_PARALLEL=${SSA_PARALLELISM} is the whole point
# of this rescue: it tells the (now-parallelized) TS/Java/C# SSA prescans to
# fan out 8 per-project subprocesses at a time instead of the default 4. With
# only 3–4 repos per shard and 64 cores, we'd otherwise leave the box mostly
# idle while one PostHog tsconfig at a time crawled through type analysis.
echo "=== Starting Rescue R${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && \
  export PATH=/usr/local/go/bin:\$PATH \
  GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache \
  FORCE_COLOR=1 FORCE_TERMINAL=1 TERM=xterm-256color TZ=Asia/Jerusalem \
  MG_TS_SSA_PROJECT_PARALLEL=${SSA_PARALLELISM} \
  MG_JAVA_SSA_PROJECT_PARALLEL=${SSA_PARALLELISM} \
  MG_CS_SSA_PROJECT_PARALLEL=${SSA_PARALLELISM} && \
  MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} \
  script -qfc 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
echo "=== Scan exit: \${SCAN_EXIT} ==="

# ── Upload results ─────────────────────────────────────────────────
REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)
if [ "\${REPORT_COUNT}" -eq 0 ]; then
  for candidate in /opt/MetricGuard/Reports/oss_*/; do
    c=\$(ls "\${candidate}"mg_*.json 2>/dev/null | wc -l)
    if [ "\${c}" -gt 0 ]; then
      REPORT_DIR="\${candidate%/}"
      REPORT_COUNT="\${c}"
      break
    fi
  done
fi
echo "=== Reports: \${REPORT_COUNT} in \${REPORT_DIR} ==="
if [ "\${REPORT_COUNT}" -gt 0 ]; then
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}/shard-R${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_R${SHARD}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "SHARD_R${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /var/log/metricguard-rescue-R${SHARD}.log ${S3_BUCKET}/${ROUND}/shard-R${SHARD}/shard-R${SHARD}.log --region ${REGION}
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-R${SHARD}/_DONE --region ${REGION}

echo "=== Rescue R${SHARD} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

  INSTANCE_ID=$(aws ec2 run-instances \
    --region "$REGION" \
    --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" \
    --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$SUBNET_ID" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-active-R${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=s28-rescue}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED R${SHARD}: $INSTANCE_ID"
    FAILED_SHARDS+=("$SHARD")
  fi

  sleep 2  # stagger to avoid clone storms
done

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "All ${NUM_SHARDS} rescue instances launched. Waiting for IPs..."
sleep 15

# Sidecar — uses the SAME contract as the parent scripts, so tail_live_shard.sh
# and the .vscode/tasks.json "Tail Live S{N}" tasks work unchanged. NOTE: the
# tag name uses 'active-R{N}' (not 'active-S{N}'), so tail_shard.sh resolves
# shards by tag pattern Name=metricguard-${ROUND}-active-R{N} — works for
# rescue shards if you tail "R1", "R2", "R3" instead of "S1".
mkdir -p "${HOME}/.metricguard"
cat > "${HOME}/.metricguard/current_scan" <<SIDECAR_EOF
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=${NUM_SHARDS}
SHARD_PREFIX=R
SIDECAR_EOF
echo "Wrote ${HOME}/.metricguard/current_scan (tail with: scripts/ec2/tail_live_shard.sh R1)"

HOURLY=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60" | bc))
TOTAL=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60 * 0.5" | bc))
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — S28 Rescue (${NUM_SHARDS} shards, ${TOTAL_REPOS} repos)"
echo "  ${INSTANCE_TYPE} (64 vCPU, 128GB ARM64)"
echo "  Cost: ~\$0.60/hr × ${NUM_SHARDS} = ~\$${HOURLY}/hr | ~\$${TOTAL} total (30 min est.)"
echo "================================================================"

ACTUAL_SHARDS=${#INSTANCE_IDS[@]}
declare -a SHARD_IPS
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  SHARD_IPS[$i]="$PUBLIC_IP"
  echo ""
  echo "  Rescue R${SHARD}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-rescue-R${SHARD}.log"
done

echo ""
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Pull reports:"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
