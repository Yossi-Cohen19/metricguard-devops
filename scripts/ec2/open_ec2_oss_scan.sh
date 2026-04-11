#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Launch EC2 for Round 8 OSS Scan (248 repos)
# Usage: bash scripts/open_ec2_oss_scan.sh
# ──────────────────────────────────────────────────────────────────
set -euo pipefail

INSTANCE_TYPE="c7g.8xlarge"   # 32 vCPU, 64GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
WORKERS=30                      # 32 cores / ~4 semgrep threads = 8 workers

# ──────────────────────────────────────────────────────────────────
# User Data — bootstrap, clone repos, run Round 8 scan
# ──────────────────────────────────────────────────────────────────
USER_DATA=$(cat << 'USERDATA_EOF'
#!/bin/bash
exec > /var/log/metricguard-benchmark.log 2>&1
set -x

echo "=== MetricGuard Round 8 Bootstrap ==="
echo "Cores: $(nproc)"
echo "RAM: $(free -h | awk '/Mem:/{print $2}')"

# Install deps (AL2023 ARM64)
dnf install -y python3.11 python3.11-pip git golang jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git golang jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="us-east-1"
GH_TOKEN=$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "$REGION" --query SecretString --output text)
[ -z "$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

cd /opt
git clone --depth 1 "https://x-access-token:${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Build Go SSA binary for Linux ARM64
export HOME=/root GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1

echo "=== Engine ready: $(metricguard --version) ==="

# Clone all 248 OSS repos (flat into repos/<name>)
echo "=== Cloning OSS repos ==="
bash /opt/MetricGuard/scripts/clone_all.sh

echo "=== Repos cloned: $(ls -d repos/*/ 2>/dev/null | wc -l) ==="

# Build TS SSA engine for Linux ARM64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine (fat JAR — arch-independent)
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

# Fix ownership (user data runs as root, script expects ec2-user)
chown -R ec2-user:ec2-user /opt/MetricGuard

# Run the Round 8 scan as ec2-user
echo "=== Starting Round 8 scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && bash scripts/oss_scan_simple.sh 30"

echo "=== Round 8 COMPLETE ==="
USERDATA_EOF
)

# ──────────────────────────────────────────────────────────────────
# Launch On-Demand Instance
# ──────────────────────────────────────────────────────────────────
echo "Launching $INSTANCE_TYPE on-demand instance..."
echo "  Region: $REGION"
echo "  Key: $KEY_NAME"

# Get latest Amazon Linux 2023 AMI
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "  AMI: $AMI_ID"

# Get the VPC ID from the subnet
VPC_ID=$(aws ec2 describe-subnets \
  --region "$REGION" \
  --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' \
  --output text)
echo "  VPC: $VPC_ID"

# Get security group in the SAME VPC as the subnet
SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)

if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  echo "  Creating security group in VPC $VPC_ID..."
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
echo "  Security Group: $SG_ID"

# Get or create IAM instance profile (needs S3 + SecretsManager)
PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' \
  --output text 2>/dev/null || echo "")

if [ -z "$PROFILE_ARN" ] || [ "$PROFILE_ARN" = "None" ]; then
  echo "  Creating IAM role + instance profile..."
  aws iam create-role --role-name "$PROFILE_NAME" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
    > /dev/null 2>&1 || true
  aws iam attach-role-policy --role-name "$PROFILE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/AmazonS3FullAccess 2>/dev/null || true
  aws iam attach-role-policy --role-name "$PROFILE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/SecretsManagerReadWrite 2>/dev/null || true
  aws iam create-instance-profile --instance-profile-name "$PROFILE_NAME" > /dev/null 2>&1 || true
  aws iam add-role-to-instance-profile --instance-profile-name "$PROFILE_NAME" --role-name "$PROFILE_NAME" 2>/dev/null || true
  echo "  Waiting 10s for IAM propagation..."
  sleep 10
  PROFILE_ARN=$(aws iam get-instance-profile \
    --instance-profile-name "$PROFILE_NAME" \
    --query 'InstanceProfile.Arn' \
    --output text 2>/dev/null || echo "")
fi
echo "  IAM Profile: $PROFILE_ARN"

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
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-oss-scan}]" \
  --query 'Instances[0].InstanceId' \
  --output text)

echo ""
echo "Instance launched: $INSTANCE_ID"
echo "Waiting for public IP..."

sleep 10

PUBLIC_IP=$(aws ec2 describe-instances \
  --region "$REGION" \
  --instance-ids "$INSTANCE_ID" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' \
  --output text)

echo ""
echo "================================================================"
echo "  Instance: $INSTANCE_ID"
echo "  Type: $INSTANCE_TYPE (32 vCPU, 64GB RAM, ARM64)"
echo "  IP: $PUBLIC_IP"
echo "  SSH: ssh -i ~/.ssh/$KEY_NAME.pem ec2-user@$PUBLIC_IP"
echo "  Log: sudo tail -f /var/log/metricguard-benchmark.log"
echo "  Cost: ~\$0.97/hr on-demand"
echo "================================================================"
echo ""
echo "The instance will automatically:"
echo "  1. Install deps + clone MetricGuard"
echo "  2. Build Go SSA binary for Linux ARM64"
echo "  3. Build TS SSA engine (npx tsc)"
echo "  3b. Build Java SSA engine (mvn package)"
echo "  3c. Build C# SSA engine (dotnet publish, linux-arm64)"
echo "  4. Clone ~248 OSS repos (via clone_all.sh)"
echo "  5. Run Round 8 full scan (16 workers, all engines)"
echo "  6. Results saved to Reports/oss_round9/"
echo ""
echo "Monitor:"
echo "  ssh -i ~/.ssh/$KEY_NAME.pem ec2-user@$PUBLIC_IP 'sudo tail -f /var/log/metricguard-benchmark.log'"
echo ""
echo "Manual scan (after bootstrap):"
echo "  ssh -i ~/.ssh/$KEY_NAME.pem ec2-user@$PUBLIC_IP"
echo "  cd /opt/MetricGuard && source .venv/bin/activate"
echo "  bash scripts/oss_scan_simple.sh 30"
