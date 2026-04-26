#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — R72 RESCUE: 30 repos that timed out or were skipped
#
# Cause: repos either exceeded the 1hr SCAN_TIMEOUT during R72
#        or were silently skipped due to basename collisions in the
#        clone loop (agent, charts, go-metrics, ring).
#
# Shard layout (SR prefix distinguishes from original S1–S20):
#   SR1 (10 repos): Heaviest repos → c7g.12xlarge (48 vCPU), 42 workers
#       netdata, starrocks, autoscaler, elastic-agent, bitnami-charts,
#       opentelemetry-python-contrib, amazon-cloudwatch-agent,
#       aws-otel-collector, cloud-foundation-fabric, grafana-agent
#
#   SR2 (10 repos): Medium repos → c7g.8xlarge (32 vCPU), 36 workers
#       elasticsearch_exporter, opentelemetry-demo, opentelemetry-operator,
#       aws-cloudformation-templates, azure-monitor-baseline-alerts,
#       observability-best-practices, terraform-aws-cloudwatch,
#       community-templates, zipkin, trigger.dev
#
#   SR3 (10 repos): Lighter repos → c7g.4xlarge (16 vCPU), 24 workers
#       json_exporter, jsonnet-libs, armon-go-metrics, rcrowley-go-metrics,
#       zio, finch, tesla, ring-clojure-ring, xtdb, steampipe-mod-aws-compliance
#
# S3 output: s3://metricguard-mega-scans-REDACTED/round72/shard-SR{1,2,3}/
# SCAN_TIMEOUT: 7200 (2hr — these repos exceeded the original 1hr limit)
#
# Usage: bash scripts/ec2/rescue_r72_missing30.sh [round_override]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

ROUND="${1:-round72}"
REGION="us-east-1"
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
SCAN_TIMEOUT=7200   # 2 hours — these repos timed out at 1hr
DISK_SIZE=300       # 300GB gp3

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard ${ROUND} — MISSING-30 RESCUE"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  SR1 (c7g.12xlarge, 42w): netdata, starrocks, autoscaler,"
echo "       elastic-agent, bitnami-charts, otel-python-contrib,"
echo "       amazon-cloudwatch-agent, aws-otel-collector,"
echo "       cloud-foundation-fabric, grafana-agent"
echo "  SR2 (c7g.8xlarge,  36w): elasticsearch_exporter, otel-demo,"
echo "       otel-operator, aws-cloudformation-templates,"
echo "       azure-monitor-baseline-alerts, observability-best-practices,"
echo "       terraform-aws-cloudwatch, community-templates, zipkin, trigger.dev"
echo "  SR3 (c7g.4xlarge,  24w): json_exporter, jsonnet-libs,"
echo "       armon-go-metrics, rcrowley-go-metrics, zio, finch, tesla,"
echo "       ring-clojure-ring, xtdb, steampipe-mod-aws-compliance"
echo "  SCAN_TIMEOUT: ${SCAN_TIMEOUT}s (2hr)"
echo "  S3: ${S3_BUCKET}/${ROUND}/shard-SR{1,2,3}/"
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

SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)

PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "metricguard-benchmark-role" \
  --query 'InstanceProfile.Arn' \
  --output text 2>/dev/null || echo "")

echo "VPC: $VPC_ID | SG: $SG_ID | IAM Profile: $PROFILE_ARN"
echo ""

# ── Build userdata for a rescue shard ──────────────────────────────
# Args:
#   $1 — shard name (SR1, SR2, SR3)
#   $2 — instance type label (for display only)
#   $3 — number of workers
#   $4 — repo list block (heredoc-style string for SHARD_REPOS array)
#   $5 — clone block (explicit git clone commands with dest names)
make_userdata() {
  local SHARD_NAME="$1"
  local INST_LABEL="$2"
  local WORKERS="$3"
  local REPO_LIST="$4"
  local CLONE_BLOCK="$5"

  cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-rescue-${SHARD_NAME}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — RESCUE ${SHARD_NAME} (${INST_LABEL}, ${WORKERS} workers) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "SCAN_TIMEOUT: ${SCAN_TIMEOUT}s (2hr per repo)"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"
echo "Arch: \$(uname -m)"

# ── Install system deps (AL2023 ARM64) ────────────────────────────
dnf install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm \
  java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm \
  java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# ── Go 1.26.1 ─────────────────────────────────────────────────────
curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go  /usr/local/bin/go
ln -sf /usr/local/go/bin/gofmt /usr/local/bin/gofmt
echo "Go version: \$(go version)"

# ── .NET 10 SDK for C# SSA (ARM64) ───────────────────────────────
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# ── Clone MetricGuard ─────────────────────────────────────────────
REGION_LOCAL="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value \
  --secret-id metricguard/github-token \
  --region "\$REGION_LOCAL" \
  --query SecretString \
  --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

git config --global url."https://x-access-token:\${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK='*' GONOSUMDB='*' GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

# ── Python venv ───────────────────────────────────────────────────
python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || \
  pip install --no-cache-dir -e ".[semgrep,rich]" || \
  pip install --no-cache-dir -e .

# ── Build Go SSA (Linux ARM64) ────────────────────────────────────
export HOME=/root \
       GOPATH=/opt/MetricGuard/.go \
       GOMODCACHE=/opt/MetricGuard/.gomodcache \
       GOCACHE=/opt/MetricGuard/.gocache
cd /opt/MetricGuard/metricguard/scanners/deep_scan/go/analyzer
go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# ── Build TS SSA ──────────────────────────────────────────────────
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# ── Build Java SSA ────────────────────────────────────────────────
echo "=== Building Java SSA ==="
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# ── Build C# SSA (Linux ARM64) ───────────────────────────────────
echo "=== Building C# SSA ==="
cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1

echo "=== Engine ready: \$(metricguard --version 2>/dev/null || echo 'dev') ==="

# ── Clone this shard's repos (explicit dest names for collisions) ──
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning repos for rescue shard ${SHARD_NAME} ==="
${CLONE_BLOCK}
echo "=== Repos cloned: \$(ls -d \$REPOS_DIR/*/ 2>/dev/null | wc -l) ==="

chown -R ec2-user:ec2-user /opt/MetricGuard

# ── Run scan ──────────────────────────────────────────────────────
echo "=== Starting rescue scan ${SHARD_NAME} ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && \
  export PATH=/usr/local/go/bin:\$PATH \
         GOMODCACHE=/opt/MetricGuard/.gomodcache \
         GOCACHE=/opt/MetricGuard/.gocache \
         FORCE_COLOR=1 TERM=xterm-256color && \
  MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} \
  bash scripts/oss_scan_simple.sh ${WORKERS}"
SCAN_EXIT=\$?
echo "=== Scan exit: \${SCAN_EXIT} ==="

# ── Find reports (handle round-name variations) ───────────────────
REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)

if [ "\${REPORT_COUNT}" -eq 0 ]; then
  echo "=== Expected dir empty, searching all oss_ dirs... ==="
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

# ── Upload to S3 ──────────────────────────────────────────────────
if [ "\${REPORT_COUNT}" -gt 0 ]; then
  echo "=== Uploading \${REPORT_COUNT} reports to S3 ==="
  aws s3 sync "\${REPORT_DIR}/" ${S3_BUCKET}/${ROUND}/shard-${SHARD_NAME}/ \
    --exclude "oss_round*/*" --region ${REGION}
  echo "RESCUE_${SHARD_NAME}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "=== WARNING: No reports found! ==="
  ls -la /opt/MetricGuard/Reports/ 2>/dev/null || true
  echo "RESCUE_${SHARD_NAME}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-${SHARD_NAME}/_DONE --region ${REGION}

echo "=== RESCUE ${SHARD_NAME} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
}

# ──────────────────────────────────────────────────────────────────
# SR1 — Heaviest repos (c7g.12xlarge, 48 vCPU, 42 workers)
# Includes all known collision names: grafana/agent → grafana-agent,
#   bitnami/charts → bitnami-charts
# ──────────────────────────────────────────────────────────────────
SR1_CLONE_BLOCK='
git clone --depth 1 "https://github.com/netdata/netdata.git"                              "$REPOS_DIR/netdata"                     || echo "[FAIL] netdata"
git clone --depth 1 "https://github.com/StarRocks/starrocks.git"                          "$REPOS_DIR/starrocks"                   || echo "[FAIL] starrocks"
git clone --depth 1 "https://github.com/kubernetes/autoscaler.git"                        "$REPOS_DIR/autoscaler"                  || echo "[FAIL] autoscaler"
git clone --depth 1 "https://github.com/elastic/elastic-agent.git"                        "$REPOS_DIR/elastic-agent"               || echo "[FAIL] elastic-agent"
git clone --depth 1 "https://github.com/bitnami/charts.git"                               "$REPOS_DIR/bitnami-charts"              || echo "[FAIL] bitnami-charts"
git clone --depth 1 "https://github.com/open-telemetry/opentelemetry-python-contrib.git"  "$REPOS_DIR/opentelemetry-python-contrib" || echo "[FAIL] opentelemetry-python-contrib"
git clone --depth 1 "https://github.com/aws/amazon-cloudwatch-agent.git"                  "$REPOS_DIR/amazon-cloudwatch-agent"     || echo "[FAIL] amazon-cloudwatch-agent"
git clone --depth 1 "https://github.com/aws-observability/aws-otel-collector.git"         "$REPOS_DIR/aws-otel-collector"          || echo "[FAIL] aws-otel-collector"
git clone --depth 1 "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"  "$REPOS_DIR/cloud-foundation-fabric"     || echo "[FAIL] cloud-foundation-fabric"
git clone --depth 1 "https://github.com/grafana/agent.git"                                "$REPOS_DIR/grafana-agent"               || echo "[FAIL] grafana-agent"
'

SR1_USERDATA=$(make_userdata "SR1" "c7g.12xlarge/48vCPU" "42" "" "$SR1_CLONE_BLOCK")

echo "Launching SR1 (c7g.12xlarge, 42 workers): netdata, starrocks, autoscaler, elastic-agent, bitnami-charts, otel-python-contrib, amazon-cloudwatch-agent, aws-otel-collector, cloud-foundation-fabric, grafana-agent..."
INSTANCE_SR1=$(aws ec2 run-instances \
  --region "$REGION" \
  --image-id "$AMI_ID" \
  --instance-type "c7g.12xlarge" \
  --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
  --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" \
  --subnet-id "$SUBNET_ID" \
  --associate-public-ip-address \
  ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
  --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
  --user-data "$SR1_USERDATA" \
  --instance-initiated-shutdown-behavior terminate \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-SR1},{Key=Round,Value=${ROUND}},{Key=Rescue,Value=missing30}]" \
  --query 'Instances[0].InstanceId' \
  --output text 2>&1)

if echo "$INSTANCE_SR1" | grep -q "^i-"; then
  echo "  SR1 launched: $INSTANCE_SR1"
else
  echo "  SR1 FAILED: $INSTANCE_SR1"
  INSTANCE_SR1=""
fi

sleep 3

# ──────────────────────────────────────────────────────────────────
# SR2 — Medium repos (c7g.8xlarge, 32 vCPU, 36 workers)
# ──────────────────────────────────────────────────────────────────
SR2_CLONE_BLOCK='
git clone --depth 1 "https://github.com/prometheus-community/elasticsearch_exporter.git"  "$REPOS_DIR/elasticsearch_exporter"      || echo "[FAIL] elasticsearch_exporter"
git clone --depth 1 "https://github.com/open-telemetry/opentelemetry-demo.git"            "$REPOS_DIR/opentelemetry-demo"          || echo "[FAIL] opentelemetry-demo"
git clone --depth 1 "https://github.com/open-telemetry/opentelemetry-operator.git"        "$REPOS_DIR/opentelemetry-operator"      || echo "[FAIL] opentelemetry-operator"
git clone --depth 1 "https://github.com/awslabs/aws-cloudformation-templates.git"         "$REPOS_DIR/aws-cloudformation-templates" || echo "[FAIL] aws-cloudformation-templates"
git clone --depth 1 "https://github.com/Azure/azure-monitor-baseline-alerts.git"          "$REPOS_DIR/azure-monitor-baseline-alerts" || echo "[FAIL] azure-monitor-baseline-alerts"
git clone --depth 1 "https://github.com/aws-observability/observability-best-practices.git" "$REPOS_DIR/observability-best-practices" || echo "[FAIL] observability-best-practices"
git clone --depth 1 "https://github.com/terraform-aws-modules/terraform-aws-cloudwatch.git" "$REPOS_DIR/terraform-aws-cloudwatch"  || echo "[FAIL] terraform-aws-cloudwatch"
git clone --depth 1 "https://github.com/influxdata/community-templates.git"               "$REPOS_DIR/community-templates"         || echo "[FAIL] community-templates"
git clone --depth 1 "https://github.com/openzipkin/zipkin.git"                            "$REPOS_DIR/zipkin"                      || echo "[FAIL] zipkin"
git clone --depth 1 "https://github.com/triggerdotdev/trigger.dev.git"                    "$REPOS_DIR/trigger.dev"                 || echo "[FAIL] trigger.dev"
'

SR2_USERDATA=$(make_userdata "SR2" "c7g.8xlarge/32vCPU" "36" "" "$SR2_CLONE_BLOCK")

echo "Launching SR2 (c7g.8xlarge, 36 workers): elasticsearch_exporter, otel-demo, otel-operator, aws-cfn-templates, azure-monitor-baseline-alerts, obs-best-practices, terraform-aws-cloudwatch, community-templates, zipkin, trigger.dev..."
INSTANCE_SR2=$(aws ec2 run-instances \
  --region "$REGION" \
  --image-id "$AMI_ID" \
  --instance-type "c7g.8xlarge" \
  --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
  --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" \
  --subnet-id "$SUBNET_ID" \
  --associate-public-ip-address \
  ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
  --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
  --user-data "$SR2_USERDATA" \
  --instance-initiated-shutdown-behavior terminate \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-SR2},{Key=Round,Value=${ROUND}},{Key=Rescue,Value=missing30}]" \
  --query 'Instances[0].InstanceId' \
  --output text 2>&1)

if echo "$INSTANCE_SR2" | grep -q "^i-"; then
  echo "  SR2 launched: $INSTANCE_SR2"
else
  echo "  SR2 FAILED: $INSTANCE_SR2"
  INSTANCE_SR2=""
fi

sleep 3

# ──────────────────────────────────────────────────────────────────
# SR3 — Lighter repos (c7g.4xlarge, 16 vCPU, 24 workers)
# Includes collisions: armon/go-metrics → armon-go-metrics,
#   rcrowley/go-metrics → rcrowley-go-metrics,
#   ring-clojure/ring → ring-clojure-ring
# ──────────────────────────────────────────────────────────────────
SR3_CLONE_BLOCK='
git clone --depth 1 "https://github.com/prometheus-community/json_exporter.git"           "$REPOS_DIR/json_exporter"               || echo "[FAIL] json_exporter"
git clone --depth 1 "https://github.com/grafana/jsonnet-libs.git"                         "$REPOS_DIR/jsonnet-libs"                || echo "[FAIL] jsonnet-libs"
git clone --depth 1 "https://github.com/armon/go-metrics.git"                             "$REPOS_DIR/armon-go-metrics"            || echo "[FAIL] armon-go-metrics"
git clone --depth 1 "https://github.com/rcrowley/go-metrics.git"                          "$REPOS_DIR/rcrowley-go-metrics"         || echo "[FAIL] rcrowley-go-metrics"
git clone --depth 1 "https://github.com/zio/zio.git"                                      "$REPOS_DIR/zio"                         || echo "[FAIL] zio"
git clone --depth 1 "https://github.com/sneako/finch.git"                                 "$REPOS_DIR/finch"                       || echo "[FAIL] finch"
git clone --depth 1 "https://github.com/elixir-tesla/tesla.git"                           "$REPOS_DIR/tesla"                       || echo "[FAIL] tesla"
git clone --depth 1 "https://github.com/ring-clojure/ring.git"                            "$REPOS_DIR/ring-clojure-ring"           || echo "[FAIL] ring-clojure-ring"
git clone --depth 1 "https://github.com/xtdb/xtdb.git"                                    "$REPOS_DIR/xtdb"                        || echo "[FAIL] xtdb"
git clone --depth 1 "https://github.com/turbot/steampipe-mod-aws-compliance.git"          "$REPOS_DIR/steampipe-mod-aws-compliance" || echo "[FAIL] steampipe-mod-aws-compliance"
'

SR3_USERDATA=$(make_userdata "SR3" "c7g.4xlarge/16vCPU" "24" "" "$SR3_CLONE_BLOCK")

echo "Launching SR3 (c7g.4xlarge, 24 workers): json_exporter, jsonnet-libs, armon-go-metrics, rcrowley-go-metrics, zio, finch, tesla, ring-clojure-ring, xtdb, steampipe-mod-aws-compliance..."
INSTANCE_SR3=$(aws ec2 run-instances \
  --region "$REGION" \
  --image-id "$AMI_ID" \
  --instance-type "c7g.4xlarge" \
  --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
  --key-name "$KEY_NAME" \
  --security-group-ids "$SG_ID" \
  --subnet-id "$SUBNET_ID" \
  --associate-public-ip-address \
  ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
  --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
  --user-data "$SR3_USERDATA" \
  --instance-initiated-shutdown-behavior terminate \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-rescue-SR3},{Key=Round,Value=${ROUND}},{Key=Rescue,Value=missing30}]" \
  --query 'Instances[0].InstanceId' \
  --output text 2>&1)

if echo "$INSTANCE_SR3" | grep -q "^i-"; then
  echo "  SR3 launched: $INSTANCE_SR3"
else
  echo "  SR3 FAILED: $INSTANCE_SR3"
  INSTANCE_SR3=""
fi

# ── Wait for IPs ───────────────────────────────────────────────────
echo ""
echo "Waiting 15s for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — RESCUE SR1/SR2/SR3"
echo "  30 repos | SCAN_TIMEOUT=7200s (2hr each)"
echo "  SR1: c7g.12xlarge (~\$0.30/hr spot) | 10 heavy repos"
echo "  SR2: c7g.8xlarge  (~\$0.20/hr spot) | 10 medium repos"
echo "  SR3: c7g.4xlarge  (~\$0.10/hr spot) | 10 light repos"
echo "  Est. total cost: ~\$1.20 (2hr run)"
echo "================================================================"
echo ""

# ── Print SSH connection strings ───────────────────────────────────
for pair in "SR1:$INSTANCE_SR1" "SR2:$INSTANCE_SR2" "SR3:$INSTANCE_SR3"; do
  SNAME="${pair%%:*}"
  IID="${pair##*:}"
  if [ -z "$IID" ]; then
    echo "  ${SNAME}: FAILED TO LAUNCH"
    continue
  fi
  if echo "$IID" | grep -q "^i-"; then
    IP=$(aws ec2 describe-instances \
      --region "$REGION" \
      --instance-ids "$IID" \
      --query 'Reservations[0].Instances[0].PublicIpAddress' \
      --output text 2>/dev/null || echo "pending")
    echo "  Rescue ${SNAME}: ${IID} — ${IP}"
    echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${IP}"
    echo "    Log: sudo tail -f /var/log/metricguard-rescue-${SNAME}.log"
  else
    echo "  ${SNAME}: FAILED — ${IID}"
  fi
done

echo ""
echo "Check completion:"
echo "  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo ""
echo "Terminate all rescue instances:"
INST_LIST=""
for IID in "$INSTANCE_SR1" "$INSTANCE_SR2" "$INSTANCE_SR3"; do
  [ -n "$IID" ] && echo "$IID" | grep -q "^i-" && INST_LIST="$INST_LIST $IID"
done
echo "  aws ec2 terminate-instances --region ${REGION} --instance-ids${INST_LIST}"
