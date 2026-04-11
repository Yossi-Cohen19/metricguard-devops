#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Launch EC2 (ARM64 Graviton) for Trap Benchmark
# Usage: bash scripts/open_ec2_for_traps.sh
# ──────────────────────────────────────────────────────────────────
set -euo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
S3_BUCKET="metricguard-mega-scans-REDACTED"

echo "================================================================"
echo "  MetricGuard Trap Benchmark Launcher"
echo "  Instance type: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────

# Get latest Amazon Linux 2023 ARM64 AMI
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI (ARM64): $AMI_ID"

# Get VPC from subnet
VPC_ID=$(aws ec2 describe-subnets \
  --region "$REGION" \
  --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' \
  --output text)
echo "VPC: $VPC_ID"

# Get or create security group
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

# Get or create IAM instance profile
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
# User-data (runs ON the instance)
# ──────────────────────────────────────────────────────────────────
USER_DATA=$(cat << 'USERDATA_EOF'
#!/bin/bash
exec > /var/log/metricguard-benchmark.log 2>&1
set -x

echo "Starting MetricGuard Trap Benchmark..."
CORES=$(nproc)
echo "Detected $CORES cores"
echo "Arch: $(uname -m)"
echo "RAM: $(free -h | awk '/Mem:/{print $2}')"

# ──────────────────────────────────────────────────────────────
# 1. Install Deps (AL2023 ARM64)
# ──────────────────────────────────────────────────────────────
dnf install -y python3.11 python3.11-pip git golang jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git golang jq nodejs npm gcc gcc-c++ make java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
echo "WARN: package install had issues, continuing..."

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# ──────────────────────────────────────────────────────────────
# 2. Get GitHub Token
# ──────────────────────────────────────────────────────────────
REGION="us-east-1"
GH_TOKEN=$(aws secretsmanager get-secret-value \
  --secret-id metricguard/github-token \
  --region "$REGION" \
  --query SecretString --output text)

if [ -z "$GH_TOKEN" ]; then
  echo "ERROR: Failed to get GitHub token"
  exit 1
fi

# ──────────────────────────────────────────────────────────────
# 3. Clone & Setup
# ──────────────────────────────────────────────────────────────
cd /opt
git clone --depth 1 "https://x-access-token:${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Go SSA binary — rebuild for Linux ARM64
export HOME=/root
export GOPATH=/root/go
export GOMODCACHE=/root/go/pkg/mod
export GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer
go build -o mg-go-ssa . || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine (fat JAR — arch-independent)
echo "=== Building Java SSA ==="
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# Build C# SSA engine for Linux ARM64
echo "=== Building C# SSA ==="
cd metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

# Pre-warm Go module cache for trap analysis
echo "Pre-building Go module cache for Traps/go/..."
cd Traps/go && go mod download 2>/dev/null && go build ./... 2>/dev/null || true
cd /opt/MetricGuard

export FORCE_COLOR=1

metricguard scan --help > /dev/null 2>&1
echo "Engine ready: $(metricguard --version 2>/dev/null || echo 'unknown')"

# ──────────────────────────────────────────────────────────────
# 4. Config
# ──────────────────────────────────────────────────────────────
BUCKET="metricguard-mega-scans-REDACTED"
RUN_ID="run-$(date +%Y-%m-%d-%H%M)"
WORKERS=$((CORES * 80 / 100))
[ "$WORKERS" -lt 10 ] && WORKERS=10

echo "Workers: $WORKERS"
echo "Traps: $(find Traps/ -type f | wc -l)"

START_TIME=$(date +%s)

# ──────────────────────────────────────────────────────────────
# 5. Scan ALL traps (single run)
# ──────────────────────────────────────────────────────────────
echo "Scanning Traps/ ..."
metricguard scan Traps/ \
  --format json \
  --output Reports/mega_scan.json \
  --workers "$WORKERS" --ssa-timeout 3600
RC=$?
if [ "$RC" -ge 2 ]; then
  echo "WARN: Scan failed (exit $RC)"
fi

END_TIME=$(date +%s)
ELAPSED=$((END_TIME - START_TIME))
echo "Scan time: ${ELAPSED}s ($((ELAPSED / 60))m)"

# ──────────────────────────────────────────────────────────────
# 6. Evaluate & Print Scorecard
# ──────────────────────────────────────────────────────────────
python scripts/evaluate_benchmark.py Reports/mega_scan.json

python3 -c "
import json
with open('Reports/benchmark_scorecard.json') as f:
    sc = json.load(f)
print()
print('=' * 60)
print(f'  GLOBAL: {sc[\"overall_success_rate_pct\"]}% success | {sc[\"precision_pct\"]}% precision | {sc[\"recall_pct\"]}% recall')
print(f'  TP={sc[\"true_positives\"]} TN={sc[\"true_negatives\"]} FP={sc[\"false_positives\"]} FN={sc[\"false_negatives\"]} / {sc[\"total_traps\"]} traps')
print('=' * 60)
for lang, d in sorted(sc['per_language'].items(), key=lambda x: x[1]['success_rate_pct'], reverse=True):
    print(f'  {lang:<12} {d[\"success_rate_pct\"]:>5.1f}%  TP={d[\"tp\"]:>3} TN={d[\"tn\"]:>3} FP={d[\"fp\"]:>3} FN={d[\"fn\"]:>3}')
"

# ──────────────────────────────────────────────────────────────
# 7. Upload ALL reports to S3
# ──────────────────────────────────────────────────────────────
echo "Uploading to s3://$BUCKET/$RUN_ID/ ..."

# Scorecard + scan report
aws s3 cp Reports/benchmark_scorecard.json "s3://$BUCKET/$RUN_ID/benchmark_scorecard.json" || true
aws s3 cp Reports/mega_scan.json "s3://$BUCKET/$RUN_ID/mega_scan.json" || true

# EC2 run log
cp /var/log/metricguard-benchmark.log Reports/ec2_run.log 2>/dev/null || true
aws s3 cp Reports/ec2_run.log "s3://$BUCKET/$RUN_ID/ec2_run.log" || true

echo ""
echo "Done! Scan time: ${ELAPSED}s ($((ELAPSED / 60))m)"
echo "Results: s3://$BUCKET/$RUN_ID/"

# Keep instance alive for interactive use
echo "Instance running. Shut down with: sudo shutdown -h now"
USERDATA_EOF
)

# ──────────────────────────────────────────────────────────────────
# Launch instance
# ──────────────────────────────────────────────────────────────────
echo "Launching ${INSTANCE_TYPE}..."

INSTANCE_ID=$(aws ec2 run-instances \
  --region "$REGION" \
  --image-id "$AMI_ID" \
  --instance-type "$INSTANCE_TYPE" \
  --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" \
  --subnet-id "$SUBNET_ID" \
  --associate-public-ip-address \
  ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":200,"VolumeType":"gp3","Iops":6000,"Throughput":400}}]' \
  --user-data "$USER_DATA" \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-trap-benchmark}]" \
  --query 'Instances[0].InstanceId' \
  --output text)

echo "Instance launched: $INSTANCE_ID"
echo "Waiting for public IP..."
sleep 15

PUBLIC_IP=$(aws ec2 describe-instances \
  --region "$REGION" \
  --instance-ids "$INSTANCE_ID" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' \
  --output text 2>/dev/null || echo "pending")

echo ""
echo "================================================================"
echo "  MetricGuard Trap Benchmark"
echo "  Instance: ${INSTANCE_ID} (${INSTANCE_TYPE})"
echo "  IP: ${PUBLIC_IP}"
echo "  Cost: ~\$1.94/hr"
echo "================================================================"
echo ""
echo "  SSH:  ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
echo "  Log:  sudo tail -f /var/log/metricguard-benchmark.log"
echo ""
echo "  Terminate when done:"
echo "    aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_ID}"
echo ""
