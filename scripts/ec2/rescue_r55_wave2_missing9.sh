#!/usr/bin/env bash
# Rescue script for 9 repos that timed out in R55 Wave 2.
# R1 (5 repos): tempo, spring-cloud-gateway, cortex, gitea, tidb
# R2 (4 repos): orleans, SpecFlow, mimir, keda
# Uploads to: round55-wave2/shard-R1/ and round55-wave2/shard-R2/
# Usage: bash scripts/ec2/rescue_r55_wave2_missing9.sh [round55]
set -uo pipefail

ROUND="${1:-round55}"
REGION="us-east-1"
INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
WORKERS=45
SCAN_TIMEOUT=9000
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
DISK_SIZE=300

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R55 Wave 2 — MISSING-9 RESCUE"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  R1: tempo, spring-cloud-gateway, cortex, gitea, tidb"
echo "  R2: orleans, SpecFlow, mimir, keda"
echo "  S3: ${S3_BUCKET}/${ROUND}-wave2/shard-R{1,2}/"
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

# ── Build userdata for one rescue shard ────────────────────────────
make_userdata() {
  local SHARD_NAME="$1"
  local REPO_LIST="$2"
  local LABEL="$3"

  cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-${SHARD_NAME}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — RESCUE ${SHARD_NAME} (${LABEL}) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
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
    if [ "\${c}" -gt 0 ]; then
      REPORT_DIR="\${candidate%/}"
      REPORT_COUNT="\${c}"
      break
    fi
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

# ── Launch R1: tempo, spring-cloud-gateway, cortex, gitea, tidb ────
R1_REPOS='  "https://github.com/grafana/tempo.git"
  "https://github.com/spring-projects/spring-cloud-gateway.git"
  "https://github.com/cortexproject/cortex.git"
  "https://github.com/gitea/gitea.git"
  "https://github.com/pingcap/tidb.git"'

echo "Launching R1 (tempo, spring-cloud-gateway, cortex, gitea, tidb)..."
UD1=$(make_userdata "R1" "$R1_REPOS" "tempo/spring-cloud-gateway/cortex/gitea/tidb")

INSTANCE_R1=$(aws ec2 run-instances \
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
  --user-data "$UD1" \
  --instance-initiated-shutdown-behavior terminate \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-R1},{Key=Round,Value=${ROUND}}]" \
  --query 'Instances[0].InstanceId' \
  --output text 2>&1)

if echo "$INSTANCE_R1" | grep -q "^i-"; then
  echo "  R1 launched: $INSTANCE_R1 ✓"
else
  echo "  R1 FAILED: $INSTANCE_R1"
fi

# ── Launch R2: orleans, SpecFlow, mimir, keda ──────────────────────
R2_REPOS='  "https://github.com/microsoft/orleans.git"
  "https://github.com/SpecFlowOSS/SpecFlow.git"
  "https://github.com/grafana/mimir.git"
  "https://github.com/keda-io/keda.git"'

echo "Launching R2 (orleans, SpecFlow, mimir, keda)..."
UD2=$(make_userdata "R2" "$R2_REPOS" "orleans/SpecFlow/mimir/keda")

INSTANCE_R2=$(aws ec2 run-instances \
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
  --user-data "$UD2" \
  --instance-initiated-shutdown-behavior terminate \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-R2},{Key=Round,Value=${ROUND}}]" \
  --query 'Instances[0].InstanceId' \
  --output text 2>&1)

if echo "$INSTANCE_R2" | grep -q "^i-"; then
  echo "  R2 launched: $INSTANCE_R2 ✓"
else
  echo "  R2 FAILED: $INSTANCE_R2"
fi

echo ""
sleep 15

# ── Print IPs ──────────────────────────────────────────────────────
for pair in "R1:$INSTANCE_R1" "R2:$INSTANCE_R2"; do
  SNAME="${pair%%:*}"
  IID="${pair##*:}"
  if echo "$IID" | grep -q "^i-"; then
    IP=$(aws ec2 describe-instances --region "$REGION" --instance-ids "$IID" \
      --query 'Reservations[0].Instances[0].PublicIpAddress' --output text 2>/dev/null || echo "pending")
    echo "  Rescue ${SNAME}: ${IID} — ${IP}"
    echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${IP}"
    echo "    Log: sudo tail -f /var/log/metricguard-rescue-${SNAME}.log"
  fi
done

echo ""
echo "Check completion:"
echo "  aws s3 ls ${S3_BUCKET}/${ROUND}-wave2/ --recursive | grep _DONE"
