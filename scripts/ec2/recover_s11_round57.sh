#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — S11 Recovery for round57
# Rocket.Chat already completed. Re-runs the 11 missing repos.
# Uploads results to round57-small/shard-S11/ (merges with existing).
# Usage: bash scripts/ec2/recover_s11_round57.sh
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
REGION="us-east-1"
WORKERS=45
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="round57"
SCAN_TIMEOUT=3600
DISK_SIZE=400

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard S11 RECOVERY — round57"
echo "  Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  11 missing repos from shard S11 (Rocket.Chat already done)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}-small/shard-S11/ (merge)"
echo "================================================================"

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

SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)
echo "Security Group: $SG_ID"

PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' \
  --output text 2>/dev/null || echo "")
echo "IAM Profile: $PROFILE_ARN"

USER_DATA=$(cat << 'USERDATA_EOF'
#!/bin/bash
exec > /var/log/metricguard-s11-recovery.log 2>&1
set -x

echo "=== MetricGuard round57 — S11 RECOVERY (11 repos) ==="

# Install deps (AL2023 ARM64)
dnf install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# Install Go 1.26.1
curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
echo "Go version: $(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="us-east-1"
GH_TOKEN=$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "$REGION" --query SecretString --output text)
[ -z "$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

git config --global url."https://x-access-token:${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
git clone --depth 1 "https://x-access-token:${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Build Go SSA binary for Linux ARM64
export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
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

echo "=== Engine ready: $(metricguard --version) ==="

# ── Clone the 11 missing S11 repos ───────────────────────────────
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "$REPOS_DIR"

MISSING_REPOS=(
  "https://github.com/argoproj/argo-rollouts.git"
  "https://github.com/hashicorp/boundary.git"
  "https://github.com/resilience4j/resilience4j.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/apache/iceberg.git"
  "https://github.com/pingcap/tidb.git"
  "https://github.com/angular/angular-cli.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/OpenFeign/feign.git"
  "https://github.com/payloadcms/payload.git"
  "https://github.com/mage-ai/mage-ai.git"
)

echo "=== Cloning ${#MISSING_REPOS[@]} missing repos ==="
for url in "${MISSING_REPOS[@]}"; do
  name=$(basename "$url" .git)
  dest="$REPOS_DIR/$name"
  if [ -d "$dest/.git" ]; then
    echo "[SKIP] $name"
    continue
  fi
  echo "[CLONE] $name ..."
  git clone --depth 1 "$url" "$dest" || echo "[FAIL] $name — clone failed"
done

echo "=== Repos cloned: $(ls -d $REPOS_DIR/*/ 2>/dev/null | wc -l) ==="

chown -R ec2-user:ec2-user /opt/MetricGuard

echo "=== Starting S11 recovery scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=round57 MG_SCAN_TIMEOUT=3600 bash scripts/oss_scan_simple.sh 45"
SCAN_EXIT=$?
echo "=== Scan exit code: ${SCAN_EXIT} ==="

# ── Upload results — merge into existing S11 folder ──────────────
REPORT_DIR="/opt/MetricGuard/Reports/oss_round57"
REPORT_COUNT=$(ls ${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)

if [ "${REPORT_COUNT}" -eq 0 ]; then
  for candidate in /opt/MetricGuard/Reports/oss_*/; do
    c=$(ls "${candidate}"mg_*.json 2>/dev/null | wc -l)
    if [ "${c}" -gt 0 ]; then
      REPORT_DIR="${candidate%/}"
      REPORT_COUNT="${c}"
      echo "=== Found ${c} reports in ${REPORT_DIR} ==="
      break
    fi
  done
fi

echo "=== Reports: ${REPORT_COUNT} in ${REPORT_DIR} ==="

if [ "${REPORT_COUNT}" -gt 0 ]; then
  echo "=== Uploading to S3 (merging with existing S11 results) ==="
  aws s3 sync ${REPORT_DIR}/ s3://metricguard-mega-scans-REDACTED/round57-small/shard-S11/ --region us-east-1
  echo "S11_RECOVERY_COMPLETE reports=${REPORT_COUNT} commit=$(cd /opt/MetricGuard && git rev-parse --short HEAD)" > /tmp/recovery_done
else
  echo "=== WARNING: No reports ==="
  echo "S11_RECOVERY_FAILED reports=0 exit=${SCAN_EXIT}" > /tmp/recovery_done
fi
aws s3 cp /tmp/recovery_done s3://metricguard-mega-scans-REDACTED/round57-small/shard-S11/_RECOVERY_DONE --region us-east-1

echo "=== S11 Recovery COMPLETE — shutting down ==="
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
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-round57-s11-recovery},{Key=Round,Value=round57}]" \
  --query 'Instances[0].InstanceId' \
  --output text 2>&1)

if echo "$INSTANCE_ID" | grep -q "^i-"; then
  echo "Launched: $INSTANCE_ID"
  sleep 10
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$INSTANCE_ID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  echo ""
  echo "  SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "  Log: sudo tail -f /var/log/metricguard-s11-recovery.log"
  echo ""
  echo "Check completion: aws s3 ls ${S3_BUCKET}/round57-small/shard-S11/ | grep _RECOVERY_DONE"
  echo "Terminate: aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_ID}"
else
  echo "FAILED to launch: $INSTANCE_ID"
  exit 1
fi
