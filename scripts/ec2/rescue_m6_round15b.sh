#!/bin/bash
# Rescue script for Round 15b shard M6 (27 repos that were lost)
set -euo pipefail

INSTANCE_TYPE="c7g.4xlarge"
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
REGION="us-east-1"
WORKERS=15
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="round15b"
SCAN_TIMEOUT=3600
DISK_SIZE=200

AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI: $AMI_ID"

VPC_ID=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' --output text)

SG_ID=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null)
echo "SG: $SG_ID"

PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name metricguard-benchmark-role \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")
echo "IAM: $PROFILE_ARN"

USER_DATA=$(cat << 'USERDATA_EOF'
#!/bin/bash
exec > /var/log/metricguard-rescue-M6.log 2>&1
set -x

echo "=== MetricGuard round15b — RESCUE M6 (27 repos) ==="

# Install deps
dnf install -y python3.11 python3.11-pip git golang jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# .NET 10
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="us-east-1"
GH_TOKEN=$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "$REGION" --query SecretString --output text)
[ -z "$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

cd /opt
git clone --depth 1 "https://x-access-token:${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Build Go SSA
export HOME=/root GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA
cd metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || true
npx tsc --project tsconfig.json 2>&1 || true
cd /opt/MetricGuard

# Build Java SSA
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# Build C# SSA
cd metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1
echo "=== Engine ready: $(metricguard --version) ==="

# Clone M6 repos
SHARD_REPOS=(
  "https://github.com/Moya/Moya.git"
  "https://github.com/expressjs/express.git"
  "https://github.com/guzzle/guzzle.git"
  "https://github.com/antonbabenko/pre-commit-terraform.git"
  "https://github.com/elixir-plug/plug.git"
  "https://github.com/pi-hole/pi-hole.git"
  "https://github.com/pallets/flask.git"
  "https://github.com/openssl/openssl.git"
  "https://github.com/vlang/v.git"
  "https://github.com/OAI/OpenAPI-Specification.git"
  "https://github.com/laravel/laravel.git"
  "https://github.com/crystal-lang/crystal.git"
  "https://github.com/ohmyzsh/ohmyzsh.git"
  "https://github.com/lodash/lodash.git"
  "https://github.com/curl/curl.git"
  "https://github.com/bats-core/bats-core.git"
  "https://github.com/jqlang/jq.git"
  "https://github.com/d3/d3.git"
  "https://github.com/docker-library/official-images.git"
  "https://github.com/nim-lang/Nim.git"
  "https://github.com/nvm-sh/nvm.git"
  "https://github.com/apache/guacamole-server.git"
  "https://github.com/Automattic/wordpress.git"
  "https://github.com/symfony/symfony.git"
  "https://github.com/open-telemetry/opentelemetry-java.git"
  "https://github.com/open-telemetry/opentelemetry-python.git"
  "https://github.com/istio/istio.git"
)

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "$REPOS_DIR"

echo "=== Cloning ${#SHARD_REPOS[@]} repos ==="
for url in "${SHARD_REPOS[@]}"; do
  name=$(basename "$url" .git)
  dest="$REPOS_DIR/$name"
  [ -d "$dest/.git" ] && echo "[SKIP] $name" && continue
  echo "[CLONE] $name ..."
  git clone --depth 1 "$url" "$dest" || echo "[FAIL] $name"
done

echo "=== Repos cloned: $(ls -d $REPOS_DIR/*/ 2>/dev/null | wc -l) ==="
chown -R ec2-user:ec2-user /opt/MetricGuard

# Run scan
echo "=== Starting rescue M6 scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && MG_SCAN_ROUND=round15b MG_SCAN_TIMEOUT=3600 bash scripts/oss_scan_simple.sh 15"
SCAN_EXIT=$?
echo "=== Scan exit code: ${SCAN_EXIT} ==="

# Upload — check BOTH possible output dirs
REPORT_DIR="/opt/MetricGuard/Reports/oss_round15b"
REPORT_DIR_ALT="/opt/MetricGuard/Reports/oss_round14"

REPORT_COUNT=$(ls ${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)
ALT_COUNT=$(ls ${REPORT_DIR_ALT}/mg_*.json 2>/dev/null | wc -l)
echo "=== Reports: round15b=${REPORT_COUNT} round14=${ALT_COUNT} ==="

# Use whichever dir has reports
UPLOAD_DIR="$REPORT_DIR"
UPLOAD_COUNT="$REPORT_COUNT"
if [ "$REPORT_COUNT" -eq 0 ] && [ "$ALT_COUNT" -gt 0 ]; then
  UPLOAD_DIR="$REPORT_DIR_ALT"
  UPLOAD_COUNT="$ALT_COUNT"
  echo "=== Using fallback dir: ${UPLOAD_DIR} ==="
fi

if [ "$UPLOAD_COUNT" -gt 0 ]; then
  echo "=== Uploading ${UPLOAD_COUNT} reports to S3 ==="
  aws s3 sync ${UPLOAD_DIR}/ s3://metricguard-mega-scans-REDACTED/round15b-medium/rescue-M6/ --region us-east-1
  echo "RESCUE_M6_COMPLETE reports=${UPLOAD_COUNT}" > /tmp/shard_done
else
  echo "=== WARNING: No reports! ==="
  ls -la ${REPORT_DIR}/ ${REPORT_DIR_ALT}/ 2>/dev/null
  echo "RESCUE_M6_FAILED reports=0 exit=${SCAN_EXIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done s3://metricguard-mega-scans-REDACTED/round15b-medium/rescue-M6/_DONE --region us-east-1

echo "=== RESCUE M6 COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

INSTANCE_ID=$(aws ec2 run-instances \
  --region "$REGION" \
  --image-id "$AMI_ID" \
  --instance-type "$INSTANCE_TYPE" \
  --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" \
  --subnet-id "$SUBNET_ID" \
  --associate-public-ip-address \
  ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
  --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
  --user-data "$USER_DATA" \
  --instance-initiated-shutdown-behavior terminate \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-rescue-M6}]" \
  --query 'Instances[0].InstanceId' \
  --output text)

echo "Rescue M6 launched: $INSTANCE_ID"
echo "Waiting for public IP..."
sleep 15

PUBLIC_IP=$(aws ec2 describe-instances \
  --region "$REGION" \
  --instance-ids "$INSTANCE_ID" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' \
  --output text 2>/dev/null || echo "pending")

echo ""
echo "================================================================"
echo "  MetricGuard round15b — Rescue M6 (27 repos)"
echo "  Instance: $INSTANCE_ID — $PUBLIC_IP"
echo "================================================================"
echo ""
echo "  SSH: ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
echo ""
echo "Tail live log:"
echo "  ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP} \"sudo tail -f /var/log/metricguard-rescue-M6.log\""
echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}-medium/rescue-M6/ | grep _DONE"
