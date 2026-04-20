#!/usr/bin/env bash
# Rescue script for 4 repos that timed out in R55 Wave 2 R1 rescue.
# 4x c8g.48xlarge (192 vCPU, 150 workers) — 1 repo per instance for maximum speed.
# RA: tidb  |  RB: tempo  |  RC: cortex  |  RD: mimir
# Uploads to: round55-wave2/shard-R{A,B,C,D}/
# Usage: bash scripts/ec2/rescue_r55_wave2_missing4b.sh [round55]
set -uo pipefail

ROUND="${1:-round55}"
REGION="us-east-1"
INSTANCE_TYPE="c8g.48xlarge"   # 192 vCPU, 384GB RAM, ARM64 Graviton4
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000002"   # us-east-1b — confirmed capacity for c8g.48xlarge
WORKERS=150
SCAN_TIMEOUT=9000
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
DISK_SIZE=300

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R55 Wave 2 — MISSING-4B RESCUE"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  Instance: ${INSTANCE_TYPE} (192 vCPU) — ${WORKERS} workers each"
echo "  RA: tidb  |  RB: tempo  |  RC: cortex  |  RD: mimir"
echo "  S3: ${S3_BUCKET}/${ROUND}-wave2/shard-R{A,B,C,D}/"
echo "================================================================"
echo ""

AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' --output text)
echo "AMI (ARM64): $AMI_ID"

VPC_ID=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' --output text)

SG_ID=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null)

PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "metricguard-benchmark-role" \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")

echo "SG: $SG_ID | Profile: $PROFILE_ARN"
echo ""

make_userdata() {
  local SHARD_NAME="$1"
  local REPO_URL="$2"
  local REPO_NAME="$3"

  cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-${SHARD_NAME}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — RESCUE ${SHARD_NAME} (${REPO_NAME}) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Instance: ${INSTANCE_TYPE} (192 vCPU) — ${WORKERS} workers"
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

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"
echo "[CLONE] ${REPO_NAME} ..."
git clone --depth 1 "${REPO_URL}" "\$REPOS_DIR/${REPO_NAME}" || echo "[FAIL] ${REPO_NAME}"
echo "=== Repos cloned: \$(ls -d \$REPOS_DIR/*/ 2>/dev/null | wc -l) ==="
chown -R ec2-user:ec2-user /opt/MetricGuard

echo "=== Starting rescue scan ${SHARD_NAME} (${REPO_NAME}) ==="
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

echo "=== RESCUE ${SHARD_NAME} (${REPO_NAME}) COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
}

launch_instance() {
  local SHARD_NAME="$1"
  local UD="$2"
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

# ── Launch 4 instances ─────────────────────────────────────────────
echo "Launching RA (tidb)..."
UD_RA=$(make_userdata "RA" "https://github.com/pingcap/tidb.git" "tidb")
IID_RA=$(launch_instance "RA" "$UD_RA")
echo "$IID_RA" | grep -q "^i-" && echo "  RA launched: $IID_RA ✓" || { echo "  RA FAILED: $IID_RA"; exit 1; }

echo "Launching RB (tempo)..."
UD_RB=$(make_userdata "RB" "https://github.com/grafana/tempo.git" "tempo")
IID_RB=$(launch_instance "RB" "$UD_RB")
echo "$IID_RB" | grep -q "^i-" && echo "  RB launched: $IID_RB ✓" || { echo "  RB FAILED: $IID_RB"; exit 1; }

echo "Launching RC (cortex)..."
UD_RC=$(make_userdata "RC" "https://github.com/cortexproject/cortex.git" "cortex")
IID_RC=$(launch_instance "RC" "$UD_RC")
echo "$IID_RC" | grep -q "^i-" && echo "  RC launched: $IID_RC ✓" || { echo "  RC FAILED: $IID_RC"; exit 1; }

echo "Launching RD (mimir)..."
UD_RD=$(make_userdata "RD" "https://github.com/grafana/mimir.git" "mimir")
IID_RD=$(launch_instance "RD" "$UD_RD")
echo "$IID_RD" | grep -q "^i-" && echo "  RD launched: $IID_RD ✓" || { echo "  RD FAILED: $IID_RD"; exit 1; }

echo ""
sleep 15

echo ""
for pair in "RA:$IID_RA" "RB:$IID_RB" "RC:$IID_RC" "RD:$IID_RD"; do
  SNAME="${pair%%:*}"; IID="${pair##*:}"
  IP=$(aws ec2 describe-instances --region "$REGION" --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' --output text 2>/dev/null || echo "pending")
  echo "  Rescue ${SNAME}: ${IID} — ${IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-rescue-${SNAME}.log"
done

echo ""
echo "Check: aws s3 ls ${S3_BUCKET}/${ROUND}-wave2/ --recursive | grep _DONE"
