#!/usr/bin/env bash
# Rescue script for R54 Wave 2 shards killed by spot interruption.
# Covers 46 repos that were NOT scanned. Divides into 6 rescue shards (R1-R6).
# Uploads to the same S3 path: round54-wave2/shard-R{N}/
# Usage: bash scripts/ec2/rescue_r54_wave2.sh round54
set -euo pipefail

ROUND="${1:-round54}"
REGION="us-east-1"
INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
WORKERS=45
SCAN_TIMEOUT=6000
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
DISK_SIZE=200
NUM_SHARDS=6

# ── 46 repos NOT scanned in R54 (spot interruption killed W14-W20) ──────────
# LPT-balanced: large repos in separate shards
# R1: Rocket.Chat(TS), n8n(TS), sentry-javascript(TS)          ← heavy TS
# R2: odoo(Py), thingsboard(Java), nifi(Java), presto(Java)    ← heavy Java/Py
# R3: thanos(Go), dapr(Go), k3s(Go), keda(Go), pinot(Java)    ← Go + Java
# R4: hive(Java), pipeline(Go), harbor(Go), nats-server(Go), telegraf(Go), jaeger(Go)
# R5: mlflow, sentry-python, prefect, pydantic, pipenv, gradio, sqlalchemy, metaflow, zuul, influxdb, kapacitor
# R6: SpecFlow, quartznet, prometheus-net, NuGetGallery, semantic-kernel, supavisor, surrealdb, neon, cloudnative-pg, calico, mc, gitea, kata-containers, tetragon, node-newrelic, sveltejs-kit, ozone
REPOS=(
  # R1 — heavy TypeScript
  "https://github.com/RocketChat/Rocket.Chat.git"
  "https://github.com/n8n-io/n8n.git"
  "https://github.com/getsentry/sentry-javascript.git"

  # R2 — heavy Python/Java
  "https://github.com/Odoo/odoo.git"
  "https://github.com/thingsboard/thingsboard.git"
  "https://github.com/apache/nifi.git"
  "https://github.com/prestodb/presto.git"
  "https://github.com/Netflix/zuul.git"

  # R3 — Go cloud-native + Java
  "https://github.com/thanos-io/thanos.git"
  "https://github.com/dapr/dapr.git"
  "https://github.com/k3s-io/k3s.git"
  "https://github.com/keda-io/keda.git"
  "https://github.com/apache/pinot.git"
  "https://github.com/apache/hive.git"
  "https://github.com/apache/ozone.git"

  # R4 — Go infra + pipeline
  "https://github.com/jaegertracing/jaeger.git"
  "https://github.com/goharbor/harbor.git"
  "https://github.com/nats-io/nats-server.git"
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/tektoncd/pipeline.git"
  "https://github.com/influxdata/kapacitor.git"
  "https://github.com/influxdata/influxdb.git"
  "https://github.com/projectcalico/calico.git"

  # R5 — Python ML/data + small repos
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/getsentry/sentry-python.git"
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/pydantic/pydantic.git"
  "https://github.com/pypa/pipenv.git"
  "https://github.com/gradio-app/gradio.git"
  "https://github.com/sqlalchemy/sqlalchemy.git"
  "https://github.com/Netflix/metaflow.git"
  "https://github.com/neondatabase/neon.git"

  # R6 — C#/.NET + misc
  "https://github.com/SpecFlowOSS/SpecFlow.git"
  "https://github.com/Quartznet/quartznet.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/NuGet/NuGetGallery.git"
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/supabase/supavisor.git"
  "https://github.com/surrealdb/surrealdb.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/minio/mc.git"
  "https://github.com/gitea/gitea.git"
  "https://github.com/kata-containers/kata-containers.git"
  "https://github.com/cilium/tetragon.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/sveltejs/kit.git"
)

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZE=$(( (TOTAL_REPOS + NUM_SHARDS - 1) / NUM_SHARDS ))

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R54 Wave 2 — RESCUE SCAN"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} unscanned repos → ${NUM_SHARDS} rescue shards (~${SHARD_SIZE} each)"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}-wave2/shard-R{N}/"
echo "================================================================"
echo ""

# ── AWS prerequisites ─────────────────────────────────────────────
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

PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "metricguard-benchmark-role" \
  --query 'InstanceProfile.Arn' \
  --output text 2>/dev/null || echo "")

echo "SG: $SG_ID | Profile: $PROFILE_ARN"
echo ""

# ── Launch rescue shards ──────────────────────────────────────────
declare -a INSTANCE_IDS

for SHARD in $(seq 1 $NUM_SHARDS); do
  START_IDX=$(( (SHARD - 1) * SHARD_SIZE ))
  END_IDX=$(( START_IDX + SHARD_SIZE ))
  [ $END_IDX -gt $TOTAL_REPOS ] && END_IDX=$TOTAL_REPOS
  SHARD_COUNT=$(( END_IDX - START_IDX ))
  [ $SHARD_COUNT -le 0 ] && continue

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Rescue shard R${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-R${SHARD}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — RESCUE Shard R${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"
echo "Arch: \$(uname -m)"

dnf install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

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

export FORCE_COLOR=1
export MG_FORCE_ENTERPRISE=1

echo "=== Engine ready: \$(metricguard --version) ==="

SHARD_REPOS=(
${SHARD_REPO_LIST})

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for rescue shard R${SHARD} ==="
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

echo "=== Starting RESCUE shard R${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} bash scripts/oss_scan_simple.sh ${WORKERS}"
SCAN_EXIT=\$?

echo "=== Scan exit: \$SCAN_EXIT ==="

REPORT_DIR=""
REPORT_COUNT=0
for candidate in /opt/MetricGuard/Reports/oss_*/; do
  c=\$(ls "\${candidate}"mg_*.json 2>/dev/null | wc -l)
  if [ "\${c}" -gt 0 ]; then
    REPORT_DIR="\${candidate%/}"
    REPORT_COUNT="\${c}"
    break
  fi
done

# Also upload logs even if no findings
LOG_DIR="\${REPORT_DIR:-/opt/MetricGuard/Reports/oss_round${ROUND}}"
aws s3 sync "\${LOG_DIR}/" ${S3_BUCKET}/${ROUND}-wave2/shard-R${SHARD}/ --region ${REGION} 2>/dev/null || true

if [ "\${REPORT_COUNT}" -gt 0 ]; then
  echo "RESCUE_R${SHARD}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "RESCUE_R${SHARD}_DONE reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}-wave2/shard-R${SHARD}/_DONE --region ${REGION}

echo "=== RESCUE Shard R${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-R${SHARD}},{Key=Round,Value=${ROUND}}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID ✓"
  else
    echo "  FAILED R${SHARD}: $INSTANCE_ID"
  fi
done

echo ""
echo "================================================================"
echo "  Rescue scan launched: ${#INSTANCE_IDS[@]}/${NUM_SHARDS} shards"
echo "  Results: ${S3_BUCKET}/${ROUND}-wave2/shard-R{1..${NUM_SHARDS}}/"
echo "  Est. duration: ~3-4h (largest shards: Odoo, thingsboard, Rocket.Chat)"
echo "================================================================"
