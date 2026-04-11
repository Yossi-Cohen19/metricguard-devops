#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# R14 Rescue — 2x c7g.16xlarge for remaining big repos
# Picks up kubernetes+linux from shard-14, node+rust from shard-7
# ──────────────────────────────────────────────────────────────────
set -euo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
REGION="us-east-1"
WORKERS=60
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="round14"
SCAN_TIMEOUT=7200

# ── 2 rescue shards — heaviest repos from shard-14 and shard-7 ───
# Shard R1: kubernetes + linux (from shard-14)
REPOS_R1=(
  "https://github.com/kubernetes/kubernetes.git"         # 9K files, ~29min
  "https://github.com/torvalds/linux.git"                # 7K files
)

# Shard R2: node + rust (from shard-7)
REPOS_R2=(
  "https://github.com/nodejs/node.git"                   # 6K files, ~14min
  "https://github.com/rust-lang/rust.git"                # 6K files, ~15min
)

echo "================================================================"
echo "  R14 RESCUE — 2x c7g.16xlarge (64 vCPU, 128GB RAM)"
echo "  vCPU: 2 × 64 = 128 (within quota headroom)"
echo "  Workers: ${WORKERS} per instance"
echo "================================================================"
echo ""

AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' --output text)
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
echo ""

declare -a INSTANCE_IDS

for SHARD in 1 2; do
  # Build repo list for this rescue shard
  SHARD_REPO_LIST=""
  VARNAME="REPOS_R${SHARD}[@]"
  for url in "${!VARNAME}"; do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${url}\""$'\n'
  done

  COUNT=$(eval "echo \${#REPOS_R${SHARD}[@]}")
  echo "Rescue R${SHARD}: ${COUNT} repos"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-R${SHARD}.log 2>&1
set -x

echo "=== R14 RESCUE Shard R${SHARD} (${COUNT} repos) ==="
echo "Cores: \$(nproc) | RAM: \$(free -h | awk '/Mem:/{print \$2}')"

dnf install -y python3.11 python3.11-pip git golang jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

export HOME=/root GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

cd metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || true
npx tsc --project tsconfig.json 2>&1 || true
cd /opt/MetricGuard

export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || true
cd /opt/MetricGuard

cd metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 -p:PublishSingleFile=true -p:PublishReadyToRun=false -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || true
cd /opt/MetricGuard

export FORCE_COLOR=1

SHARD_REPOS=(
${SHARD_REPO_LIST})

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)
  echo "[CLONE] \$name"
  git clone --depth 1 "\$url" "\$REPOS_DIR/\$name" || echo "[FAIL] \$name"
done

chown -R ec2-user:ec2-user /opt/MetricGuard

echo "=== Starting rescue R${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} bash scripts/oss_scan_simple.sh ${WORKERS}"

aws s3 sync /opt/MetricGuard/Reports/oss_${ROUND}/ ${S3_BUCKET}/${ROUND}/rescue-R${SHARD}/ --region ${REGION}
echo "RESCUE_R${SHARD}_COMPLETE" > /tmp/shard_done
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/rescue-R${SHARD}/_DONE --region ${REGION}

echo "=== Rescue R${SHARD} COMPLETE — shutting down ==="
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
    --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":300,"VolumeType":"gp3","Iops":6000,"Throughput":400}}]' \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-R${SHARD}}]" \
    --query 'Instances[0].InstanceId' \
    --output text)

  INSTANCE_IDS+=("$INSTANCE_ID")
  echo "  Launched: $INSTANCE_ID"
done

echo ""
echo "Waiting for IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  R14 Rescue — 2x c7g.16xlarge (64 vCPU, 128GB)"
echo "  vCPU: 128 additional | Cost: ~\$2.18/hr each"
echo "================================================================"

for i in 0 1; do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances --region "$REGION" --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' --output text 2>/dev/null || echo "pending")
  echo "  Rescue R${SHARD}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH: ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
done

echo ""
echo "Check: aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep rescue.*_DONE"
echo "Terminate: aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
