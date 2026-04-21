#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Launch EC2 for LARGE repos (>2K files or >500s scan time)
# Uses c7g.12xlarge (64 vCPU, 128GB RAM) for maximum parallelism
# Usage: bash scripts/open_ec2_large_oss_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -euo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=8                   # 8 shards for 24 repos (3 per shard, LPT-balanced)
WORKERS=60                     # 64 cores, 60 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-round24}"
SCAN_TIMEOUT=7200              # 2 hours per repo (large repos need time)
DISK_SIZE=300                  # 300GB — large repos need more disk

# ──────────────────────────────────────────────────────────────────
# Large repos: >10 min scan time in R25
# R26 LPT-balanced: 19 heaviest repos across 8 shards (~33-44min each)
# IMPORTANT: Every repo here must NOT appear in open_ec2_medium_oss_scan.sh
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── L1: 2 repos, ~44min — next.js (32m), keycloak (12m) ──
  "https://github.com/vercel/next.js.git"
  "https://github.com/keycloak/keycloak.git"
  # ── L2: 3 repos, ~45min — vscode (14m), aspnetcore (12m), tensorflow (9m) ──
  "https://github.com/microsoft/vscode.git"
  "https://github.com/dotnet/aspnetcore.git"
  "https://github.com/tensorflow/tensorflow.git"
  # ── L3: 3 repos, ~45min — flink (24m), gitlabhq (12m), trino (9m) ──
  "https://github.com/apache/flink.git"
  "https://github.com/gitlabhq/gitlabhq.git"
  "https://github.com/trinodb/trino.git"
  # ── L4: 3 repos, ~54min — elasticsearch (21m), runtime (24m), angular (9m) ──
  "https://github.com/elastic/elasticsearch.git"
  "https://github.com/dotnet/runtime.git"
  "https://github.com/angular/angular.git"
  # ── L5: 3 repos, ~43min — gradle (18m), kubernetes (16m), supabase (9m) ──
  "https://github.com/gradle/gradle.git"
  "https://github.com/kubernetes/kubernetes.git"
  "https://github.com/supabase/supabase.git"
  # ── L6: 3 repos, ~44min — mongo (18m), roslyn (14m), kotlin (12m) ──
  "https://github.com/mongodb/mongo.git"
  "https://github.com/dotnet/roslyn.git"
  "https://github.com/JetBrains/kotlin.git"
  # ── L7: 3 repos, ~43min — material-ui (16m), grafana (16m), sentry (11m) ──
  "https://github.com/mui/material-ui.git"
  "https://github.com/grafana/grafana.git"
  "https://github.com/getsentry/sentry.git"
  # ── L8: 4 repos, ~50min — swc (16m), hadoop (16m), datadog-agent (10m), sdk (9m) ──
  "https://github.com/swc-project/swc.git"
  "https://github.com/apache/hadoop.git"
  "https://github.com/DataDog/datadog-agent.git"
  "https://github.com/dart-lang/sdk.git"
)

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZE=$(( (TOTAL_REPOS + NUM_SHARDS - 1) / NUM_SHARDS ))

echo "================================================================"
echo "  MetricGuard LARGE Repo Scan Launcher"
echo "  ${TOTAL_REPOS} large repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo"
echo "  vCPU usage: ${NUM_SHARDS} × 48 = $((NUM_SHARDS * 48)) vCPU"
echo "  S3 output: ${S3_BUCKET}/${ROUND}-large/"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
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
    --group-id "$SG_ID" \
    --protocol tcp --port 22 --cidr 0.0.0.0/0 \
    --region "$REGION"
fi
echo "Security Group: $SG_ID"

PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' \
  --output text 2>/dev/null || echo "")

if [ -z "$PROFILE_ARN" ] || [ "$PROFILE_ARN" = "None" ]; then
  echo "Creating IAM role + instance profile..."
  aws iam create-role --role-name "$PROFILE_NAME" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
    > /dev/null 2>&1 || true
  aws iam attach-role-policy --role-name "$PROFILE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/AmazonS3FullAccess 2>/dev/null || true
  aws iam attach-role-policy --role-name "$PROFILE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/SecretsManagerReadWrite 2>/dev/null || true
  aws iam create-instance-profile --instance-profile-name "$PROFILE_NAME" > /dev/null 2>&1 || true
  aws iam add-role-to-instance-profile --instance-profile-name "$PROFILE_NAME" --role-name "$PROFILE_NAME" 2>/dev/null || true
  echo "Waiting 10s for IAM propagation..."
  sleep 10
  PROFILE_ARN=$(aws iam get-instance-profile \
    --instance-profile-name "$PROFILE_NAME" \
    --query 'InstanceProfile.Arn' \
    --output text 2>/dev/null || echo "")
fi
echo "IAM Profile: $PROFILE_ARN"
echo ""

# ──────────────────────────────────────────────────────────────────
# Launch shards
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS

for SHARD in $(seq 1 $NUM_SHARDS); do
  START_IDX=$(( (SHARD - 1) * SHARD_SIZE ))
  END_IDX=$(( START_IDX + SHARD_SIZE ))
  if [ $END_IDX -gt $TOTAL_REPOS ]; then
    END_IDX=$TOTAL_REPOS
  fi
  SHARD_COUNT=$(( END_IDX - START_IDX ))

  # Skip empty shards (more shards than repos)
  if [ $SHARD_COUNT -le 0 ]; then
    echo "Shard L${SHARD}: SKIPPED (no repos)"
    continue
  fi

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Shard L${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-L${SHARD}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — LARGE Shard L${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"
echo "Arch: \$(uname -m)"

# Install deps (AL2023 ARM64)
dnf install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# Install Go 1.26.1 (AL2023 ships 1.25.x which can't scan repos requiring >=1.25.9)
curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
ln -sf /usr/local/go/bin/gofmt /usr/local/bin/gofmt
echo "Go version: \$(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

# Configure git to use token for ALL GitHub HTTPS requests (go mod download, etc.)
git config --global url."https://x-access-token:\${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Build Go SSA binary for Linux ARM64
# R18: Use shared GOMODCACHE accessible to both root (build) and ec2-user (scan).
# Previous bug: root built to /root/go/pkg/mod, ec2-user couldn't read it.
export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine
echo "=== Building Java SSA ==="
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# Build C# SSA engine for Linux ARM64
echo "=== Building C# SSA ==="
cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1
export MG_FORCE_ENTERPRISE=1

echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard L${SHARD} ==="
for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)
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
echo "=== Starting LARGE shard L${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} bash scripts/oss_scan_simple.sh ${WORKERS}"
SCAN_EXIT=\$?
echo "=== Scan exit code: \${SCAN_EXIT} ==="

# ── Upload results (find reports wherever they landed) ────────────
REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)

# Fallback: if expected dir is empty, find the actual output dir
if [ "\${REPORT_COUNT}" -eq 0 ]; then
  echo "=== Expected dir empty, searching for reports... ==="
  for candidate in /opt/MetricGuard/Reports/oss_*/; do
    c=\$(ls "\${candidate}"mg_*.json 2>/dev/null | wc -l)
    if [ "\${c}" -gt 0 ]; then
      REPORT_DIR="\${candidate%/}"
      REPORT_COUNT="\${c}"
      echo "=== Found \${c} reports in \${REPORT_DIR} ==="
      break
    fi
  done
fi

echo "=== Reports: \${REPORT_COUNT} in \${REPORT_DIR} ==="

if [ "\${REPORT_COUNT}" -gt 0 ]; then
  echo "=== Uploading \${REPORT_COUNT} reports to S3 ==="
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}-large/shard-L${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_L${SHARD}_COMPLETE reports=\${REPORT_COUNT}" > /tmp/shard_done
else
  echo "=== WARNING: No reports found! ==="
  ls -la /opt/MetricGuard/Reports/ 2>/dev/null
  echo "SHARD_L${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}-large/shard-L${SHARD}/_DONE --region ${REGION}

echo "=== LARGE Shard L${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-large-L${SHARD}}]" \
    --query 'Instances[0].InstanceId' \
    --output text)

  INSTANCE_IDS+=("$INSTANCE_ID")
  echo "  Launched: $INSTANCE_ID"
done

echo ""
echo "All ${NUM_SHARDS} LARGE instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — LARGE Repo Scan (${NUM_SHARDS} shards)"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64 Graviton3)"
echo "  vCPU: ${NUM_SHARDS} × 48 = $((NUM_SHARDS * 48)) vCPU"
echo "  Cost: ~\$0.58/hr each (spot) = ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.58" | bc))/hr total"
echo "================================================================"

for i in $(seq 0 $((NUM_SHARDS - 1))); do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  echo ""
  echo "  Shard L${SHARD}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-shard-L${SHARD}.log"
done

# ── Collect IPs for tmux ──────────────────────────────────────────
declare -a SHARD_IPS
for i in $(seq 0 $((NUM_SHARDS - 1))); do
  SHARD_IPS[$i]=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "${INSTANCE_IDS[$i]}" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
done

echo ""
echo "Tail live logs:"
for i in $(seq 0 $((NUM_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  Shard L${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-L${SHARD}.log\""
done

echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}-large/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"

# ── Generate tmux dashboard command ──────────────────────────────
echo ""
echo "================================================================"
echo "  TMUX DASHBOARD — paste this to monitor all shards live:"
echo "================================================================"
echo ""

TMUX_SCRIPT="#!/bin/bash
tmux kill-session -t mg-large 2>/dev/null
tmux new-session -d -s mg-large 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[0]} \"sudo tail -f /var/log/metricguard-shard-L1.log\"'"

# Build a grid layout: split into columns first, then rows
# For 4 shards: 2x2 grid. For 6: 3x2. For others: vertical splits.
if [ $NUM_SHARDS -ge 2 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux split-window -h 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[1]} \"sudo tail -f /var/log/metricguard-shard-L2.log\"'"
fi
if [ $NUM_SHARDS -ge 3 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-pane -t 0
tmux split-window -v 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[2]} \"sudo tail -f /var/log/metricguard-shard-L3.log\"'"
fi
if [ $NUM_SHARDS -ge 4 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-pane -t 1
tmux split-window -v 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[3]} \"sudo tail -f /var/log/metricguard-shard-L4.log\"'"
fi
if [ $NUM_SHARDS -ge 5 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-pane -t 0
tmux split-window -v 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[4]} \"sudo tail -f /var/log/metricguard-shard-L5.log\"'"
fi
if [ $NUM_SHARDS -ge 6 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-pane -t 3
tmux split-window -v 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[5]} \"sudo tail -f /var/log/metricguard-shard-L6.log\"'"
fi
if [ $NUM_SHARDS -ge 7 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-pane -t 2
tmux split-window -v 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[6]} \"sudo tail -f /var/log/metricguard-shard-L7.log\"'"
fi
if [ $NUM_SHARDS -ge 8 ]; then
  TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-pane -t 5
tmux split-window -v 'ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[7]} \"sudo tail -f /var/log/metricguard-shard-L8.log\"'"
fi

TMUX_SCRIPT="${TMUX_SCRIPT}
tmux select-layout tiled
tmux attach-session -t mg-large"

# Write to a runnable script
TMUX_FILE="/tmp/mg-tmux-large-${ROUND}.sh"
echo "$TMUX_SCRIPT" > "$TMUX_FILE"
chmod +x "$TMUX_FILE"

echo "  bash ${TMUX_FILE}"
echo ""
echo "  Or copy-paste:"
echo "  ─────────────────────────────────────────"
echo "$TMUX_SCRIPT"
echo "  ─────────────────────────────────────────"
