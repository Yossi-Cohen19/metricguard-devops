#!/usr/bin/env bash
# open_ec2_wave5_rescue.sh — Rescue scan for 28 repos missing from round72
# 5 shards on c7g.12xlarge (48 vCPU, 96GB ARM64 Graviton3)
set -uo pipefail

ROUND="${1:-round72}"
REGION="us-east-1"
INSTANCE_TYPE="c7g.12xlarge"
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
WORKERS=45
SCAN_TIMEOUT=7200  # 2hr per repo (big repos)
NUM_SHARDS=5
DISK_SIZE=300

GIT_COMMIT=$(git rev-parse --short HEAD)
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD)

# 28 missing repos — 5 shards (6/6/6/5/5)
REPOS=(
  # S1 (6 repos) — large infra repos
  "https://github.com/netdata/netdata.git"
  "https://github.com/elastic/elastic-agent.git"
  "https://github.com/grafana/agent.git"
  "https://github.com/kubernetes/autoscaler.git"
  "https://github.com/StarRocks/starrocks.git"
  "https://github.com/bitnami/charts.git"
  # S2 (6 repos) — AWS/GCP/Azure observability
  "https://github.com/aws/amazon-cloudwatch-agent.git"
  "https://github.com/aws-observability/aws-otel-collector.git"
  "https://github.com/aws-observability/observability-best-practices.git"
  "https://github.com/awslabs/aws-cloudformation-templates.git"
  "https://github.com/Azure/azure-monitor-baseline-alerts.git"
  "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"
  # S3 (6 repos) — OTel + Grafana
  "https://github.com/open-telemetry/opentelemetry-operator.git"
  "https://github.com/open-telemetry/opentelemetry-demo.git"
  "https://github.com/open-telemetry/opentelemetry-python-contrib.git"
  "https://github.com/grafana/jsonnet-libs.git"
  "https://github.com/prometheus-community/elasticsearch_exporter.git"
  "https://github.com/prometheus-community/json_exporter.git"
  # S4 (5 repos) — Terraform + misc infra
  "https://github.com/terraform-aws-modules/terraform-aws-cloudwatch.git"
  "https://github.com/turbot/steampipe-mod-aws-compliance.git"
  "https://github.com/influxdata/community-templates.git"
  "https://github.com/triggerdotdev/trigger.dev.git"
  "https://github.com/openzipkin/zipkin.git"
  # S5 (5 repos) — Scala/Elixir/Clojure + misc
  "https://github.com/zio/zio.git"
  "https://github.com/xtdb/xtdb.git"
  "https://github.com/sneako/finch.git"
  "https://github.com/elixir-tesla/tesla.git"
  "https://github.com/ring-clojure/ring.git"
)

SHARD_SIZES=(6 6 6 5 5)
SHARD_STARTS=(0 6 12 18 23)

# Collision names — repos sharing basename across orgs
COLLISION_NAMES="charts agent"

echo "================================================================"
echo "  MetricGuard WAVE 5 RESCUE Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  28 repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (2hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~2-3hr (netdata/starrocks are huge)"
echo "================================================================"
echo ""

# ── AWS prerequisites ──────────────────────────────────────────────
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

declare -a INSTANCE_IDS
declare -a INSTANCE_SHARDS

for ((SHARD_IDX=0; SHARD_IDX<NUM_SHARDS; SHARD_IDX++)); do
  SHARD_NUM=$((SHARD_IDX + 1))
  SHARD_LABEL="SR${SHARD_NUM}"
  START=${SHARD_STARTS[$SHARD_IDX]}
  SIZE=${SHARD_SIZES[$SHARD_IDX]}
  END=$((START + SIZE - 1))

  # Build repo list for this shard (as bash array literal)
  SHARD_REPO_LIST=""
  for ((i=START; i<START+SIZE; i++)); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-${SHARD_LABEL}-w5.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — WAVE 5 RESCUE Shard ${SHARD_LABEL} (${SIZE} repos) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"
echo "Arch: \$(uname -m)"

# Install deps (AL2023 ARM64)
dnf install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# Install Go 1.26.1
curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
ln -sf /usr/local/go/bin/gofmt /usr/local/bin/gofmt
echo "Go version: \$(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="${REGION}"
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

echo "=== Engine ready ==="

# ── Clone this shard's repos ───────────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="${COLLISION_NAMES}"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard ${SHARD_LABEL} ==="
for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)

  for collision in \$COLLISION_NAMES; do
    if [ "\$name" = "\$collision" ]; then
      org=\$(echo "\$url" | sed -E "s|.*/([^/]+)/\${collision}\.git\$|\1|")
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
echo "=== Starting RESCUE shard ${SHARD_LABEL} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} bash scripts/oss_scan_simple.sh ${WORKERS}"
SCAN_EXIT=\$?
echo "=== Scan exit code: \${SCAN_EXIT} ==="

# ── Upload results ────────────────────────────────────────────────
REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)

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
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}/shard-${SHARD_LABEL}/ --region ${REGION}
  echo "SHARD_${SHARD_LABEL}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "=== WARNING: No reports found! ==="
  ls -la /opt/MetricGuard/Reports/ 2>/dev/null
  echo "SHARD_${SHARD_LABEL}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-${SHARD_LABEL}/_DONE --region ${REGION}

echo "=== RESCUE Shard ${SHARD_LABEL} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

  INSTANCE_ID=$(aws ec2 run-instances \
    --region "${REGION}" \
    --image-id "${AMI_ID}" \
    --instance-type "${INSTANCE_TYPE}" \
    --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
    --key-name "${KEY_NAME}" \
    --security-group-ids "${SG_ID}" \
    --subnet-id "${SUBNET_ID}" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-rescue-${SHARD_LABEL}},{Key=Round,Value=${ROUND}},{Key=Shard,Value=${SHARD_LABEL}},{Key=Wave,Value=5-rescue}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    INSTANCE_SHARDS+=("$SHARD_LABEL")
    echo "Rescue Shard ${SHARD_LABEL}: repos ${START}-${END} (${SIZE} repos)"
    echo "  Launched: ${INSTANCE_ID}"
  else
    echo "FAILED ${SHARD_LABEL}: ${INSTANCE_ID}"
  fi

  sleep 2
done

echo ""
echo "All ${NUM_SHARDS} rescue instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Wave 5 RESCUE (${NUM_SHARDS} shards)"
echo "  28 repos | Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB ARM64)"
echo "  Cost: ~\$0.45/hr each (spot) = ~\$2.25/hr total"
echo "  Est. total cost: ~\$6-9 (2-3hr avg run)"
echo "================================================================"
echo ""

ACTUAL_SHARDS=${#INSTANCE_IDS[@]}
for ((i=0; i<ACTUAL_SHARDS; i++)); do
  LABEL="${INSTANCE_SHARDS[$i]}"
  ID="${INSTANCE_IDS[$i]}"
  IP=$(aws ec2 describe-instances --region "${REGION}" --instance-ids "${ID}" \
    --query "Reservations[0].Instances[0].PublicIpAddress" --output text 2>/dev/null || echo "pending")
  echo "  Rescue ${LABEL}: ${ID} — ${IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/metricguard-benchmark.pem ec2-user@${IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-shard-${LABEL}-w5.log"
  echo ""
done

ALL_IDS="${INSTANCE_IDS[*]}"
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${ALL_IDS}"
