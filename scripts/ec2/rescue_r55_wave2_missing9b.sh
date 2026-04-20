#!/usr/bin/env bash
# Rescue script for 9 repos that failed due to is_fp_candidate NameError (fixed in bc3f2494).
# RE: tidb, tempo, cortex, mimir, spring-cloud-gateway, gitea, orleans, SpecFlow, keda
# R4 (c8g.48xlarge, 120 workers): tidb, tempo, cortex, mimir  — 4 large repos
# R5 (c7g.12xlarge,  45 workers): spring-cloud-gateway, gitea, orleans, SpecFlow, keda — 5 smaller repos
# Uploads to: round55-wave2/shard-R4/ and round55-wave2/shard-R5/
# Usage: bash scripts/ec2/rescue_r55_wave2_missing9b.sh [round55]
set -uo pipefail

ROUND="${1:-round55}"
REGION="us-east-1"
KEY_NAME="metricguard-benchmark"
SUBNET_ID_B="subnet-REDACTED00000002"   # us-east-1b — c8g.48xlarge capacity
SUBNET_ID_A="subnet-REDACTED00000001"   # us-east-1a — c7g capacity
SCAN_TIMEOUT=9000
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
DISK_SIZE=300

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R55 Wave 2 — MISSING-9B RESCUE (is_fp_candidate fix)"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  R4: tidb, tempo, cortex, mimir (c8g.48xlarge, 120 workers)"
echo "  R5: spring-cloud-gateway, gitea, orleans, SpecFlow, keda (c7g.12xlarge, 45 workers)"
echo "  S3: ${S3_BUCKET}/${ROUND}-wave2/shard-R{4,5}/"
echo "================================================================"
echo ""

AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' --output text)
echo "AMI (ARM64): $AMI_ID"

VPC_ID_B=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID_B" \
  --query 'Subnets[0].VpcId' --output text)
VPC_ID_A=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID_A" \
  --query 'Subnets[0].VpcId' --output text)

SG_ID_B=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID_B" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null)
SG_ID_A=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID_A" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null)

PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "metricguard-benchmark-role" \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")

echo "SG (us-east-1b): $SG_ID_B | SG (us-east-1a): $SG_ID_A | Profile: $PROFILE_ARN"
echo ""

make_userdata() {
  local SHARD_NAME="$1"
  local REPO_LIST="$2"
  local LABEL="$3"
  local WORKERS="$4"
  local INSTANCE_TYPE="$5"

  cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-${SHARD_NAME}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — RESCUE ${SHARD_NAME} (${LABEL}) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Instance: ${INSTANCE_TYPE} — ${WORKERS} workers"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"

dnf install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go

curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

git config --global url."https://x-access-token:\${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

cd metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

cd metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
echo "=== Engine ready: \$(metricguard --version) ==="

SHARD_REPOS=(
${REPO_LIST})

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos ==="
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

echo "=== Starting rescue scan ${SHARD_NAME} ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} bash scripts/oss_scan_simple.sh ${WORKERS}"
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
aws s3 sync "\${REPORT_DIR}/" ${S3_BUCKET}/${ROUND}-wave2/shard-${SHARD_NAME}/ --region ${REGION} 2>/dev/null || true

if [ "\${REPORT_COUNT}" -gt 0 ]; then
  echo "RESCUE_${SHARD_NAME}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "RESCUE_${SHARD_NAME}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}-wave2/shard-${SHARD_NAME}/_DONE --region ${REGION}

echo "=== RESCUE ${SHARD_NAME} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
}

launch_instance() {
  local SHARD_NAME="$1"
  local INSTANCE_TYPE="$2"
  local SUBNET_ID="$3"
  local SG_ID="$4"
  local UD="$5"
  aws ec2 run-instances \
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
    --user-data "$UD" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-${SHARD_NAME}},{Key=Round,Value=${ROUND}}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1
}

# ── R4: tidb, tempo, cortex, mimir (4 large repos on c8g.48xlarge) ─
R4_REPOS='  "https://github.com/pingcap/tidb.git"
  "https://github.com/grafana/tempo.git"
  "https://github.com/cortexproject/cortex.git"
  "https://github.com/grafana/mimir.git"'

echo "Launching R4 (tidb, tempo, cortex, mimir — c8g.48xlarge, 120 workers)..."
UD_R4=$(make_userdata "R4" "$R4_REPOS" "tidb/tempo/cortex/mimir" "120" "c8g.48xlarge")
IID_R4=$(launch_instance "R4" "c8g.48xlarge" "$SUBNET_ID_B" "$SG_ID_B" "$UD_R4")
echo "$IID_R4" | grep -q "^i-" && echo "  R4 launched: $IID_R4 ✓" || { echo "  R4 FAILED: $IID_R4"; exit 1; }

# ── R5: spring-cloud-gateway, gitea, orleans, SpecFlow, keda ──────
R5_REPOS='  "https://github.com/spring-projects/spring-cloud-gateway.git"
  "https://github.com/go-gitea/gitea.git"
  "https://github.com/microsoft/orleans.git"
  "https://github.com/SpecFlowOSS/SpecFlow.git"
  "https://github.com/keda-io/keda.git"'

echo "Launching R5 (spring-cloud-gateway, gitea, orleans, SpecFlow, keda — c7g.12xlarge, 45 workers)..."
UD_R5=$(make_userdata "R5" "$R5_REPOS" "spring-cloud-gateway/gitea/orleans/SpecFlow/keda" "45" "c7g.12xlarge")
IID_R5=$(launch_instance "R5" "c7g.12xlarge" "$SUBNET_ID_A" "$SG_ID_A" "$UD_R5")
echo "$IID_R5" | grep -q "^i-" && echo "  R5 launched: $IID_R5 ✓" || { echo "  R5 FAILED: $IID_R5"; }

echo ""
sleep 15

echo ""
for pair in "R4:$IID_R4" "R5:$IID_R5"; do
  SNAME="${pair%%:*}"; IID="${pair##*:}"
  if echo "$IID" | grep -q "^i-"; then
    IP=$(aws ec2 describe-instances --region "$REGION" --instance-ids "$IID" \
      --query 'Reservations[0].Instances[0].PublicIpAddress' --output text 2>/dev/null || echo "pending")
    echo "  Rescue ${SNAME}: ${IID} — ${IP}"
    echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${IP}"
    echo "    Log: sudo tail -f /var/log/metricguard-rescue-${SNAME}.log"
  fi
done

echo ""
echo "Check: aws s3 ls ${S3_BUCKET}/${ROUND}-wave2/ --recursive | grep _DONE"
