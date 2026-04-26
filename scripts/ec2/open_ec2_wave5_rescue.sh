#!/usr/bin/env bash
# open_ec2_wave5_rescue.sh — Rescue scan for 28 repos missing from round72
# 5 shards on c7g.12xlarge (48 vCPU, 96GB ARM64 Graviton3)
set -euo pipefail

ROUND="${1:-round72}"
REGION="us-east-1"
INSTANCE_TYPE="c7g.12xlarge"
AMI_ID="ami-REDACTED00000000"
KEY_NAME="metricguard-benchmark"
SECURITY_GROUP="sg-REDACTED00000001"
SUBNET_ID="subnet-REDACTED00000001"
IAM_PROFILE="arn:aws:iam::123456789012:instance-profile/metricguard-benchmark-role"
S3_BUCKET="metricguard-mega-scans-REDACTED"
WORKERS=45
SCAN_TIMEOUT=7200  # 2hr per repo (big repos)
NUM_SHARDS=5

COMMIT=$(git rev-parse --short HEAD)
BRANCH=$(git rev-parse --abbrev-ref HEAD)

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
echo "  Commit:  ${COMMIT} (${BRANCH})"
echo "  28 repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (2hr)"
echo "  S3 output: s3://${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~2-3hr (netdata/starrocks are huge)"
echo "================================================================"
echo ""

AMI_ID="ami-REDACTED00000000"
echo "AMI (ARM64): ${AMI_ID}"
echo "VPC: vpc-REDACTED00000001"
echo "Security Group: ${SECURITY_GROUP}"
echo "IAM Profile: ${IAM_PROFILE}"
echo ""

declare -a INSTANCE_IDS
declare -a INSTANCE_SHARDS

for ((SHARD_IDX=0; SHARD_IDX<NUM_SHARDS; SHARD_IDX++)); do
  SHARD_NUM=$((SHARD_IDX + 1))
  SHARD_LABEL="SR${SHARD_NUM}"
  START=${SHARD_STARTS[$SHARD_IDX]}
  SIZE=${SHARD_SIZES[$SHARD_IDX]}
  END=$((START + SIZE - 1))

  # Build repo list for this shard
  SHARD_REPOS=()
  for ((i=START; i<START+SIZE; i++)); do
    SHARD_REPOS+=("${REPOS[$i]}")
  done

  # Build clone + scan commands for userdata
  CLONE_CMDS=""
  SCAN_CMDS=""
  for url in "${SHARD_REPOS[@]}"; do
    raw_name=$(basename "$url" .git)
    # collision detection
    final_name="$raw_name"
    for collision in $COLLISION_NAMES; do
      if [ "$raw_name" = "$collision" ]; then
        org=$(echo "$url" | sed -E "s|https://github.com/([^/]+)/.*|\1|")
        final_name="${org}-${collision}"
        break
      fi
    done
    CLONE_CMDS+="
echo '[CLONE] ${final_name}...'
git clone --depth 1 '${url}' '/repos/${final_name}' 2>&1 || echo '[WARN] clone failed: ${final_name}'"
    SCAN_CMDS+="
if [ -d '/repos/${final_name}' ]; then
  echo '[SCAN] ${final_name}...'
  timeout ${SCAN_TIMEOUT} python3 -m metricguard scan '/repos/${final_name}' \
    --format json --output '/results/mg_${final_name}.json' \
    --workers ${WORKERS} --no-progress 2>>/var/log/metricguard-shard-${SHARD_LABEL}-w5.log \
    || echo '[WARN] scan failed or timed out: ${final_name}'
fi"
  done

  USERDATA=$(cat <<USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-${SHARD_LABEL}-w5.log 2>&1
set -x

# System setup
yum update -y
yum install -y git python3 python3-pip java-21-amazon-corretto-headless dotnet-sdk-8.0 unzip

# Install Go 1.26.1 ARM64
cd /tmp
curl -fsSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz -o go.tar.gz
tar -C /usr/local -xzf go.tar.gz
export PATH=\$PATH:/usr/local/go/bin
echo 'export PATH=\$PATH:/usr/local/go/bin' >> /etc/profile

# Clone MetricGuard
git clone --depth 1 --branch ${BRANCH} https://github.com/Yossi-Cohen19/MetricGuard.git /opt/metricguard
cd /opt/metricguard
git checkout ${COMMIT} 2>/dev/null || true

# Install MetricGuard
pip3 install -e ".[pro]" --quiet

# Build Go SSA binary (ARM64)
cd /opt/metricguard/metricguard/scanners/deep_scan/go/analyzer
/usr/local/go/bin/go build -o mg-go-ssa . 2>&1 || echo 'WARN: go ssa build failed'

# Build TS SSA
cd /opt/metricguard/metricguard/scanners/deep_scan/typescript
npm install --silent && npx tsc --project tsconfig.json 2>&1 || echo 'WARN: ts ssa build failed'

# Build Java SSA
cd /opt/metricguard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo 'WARN: java ssa build failed'

# Build C# SSA
cd /opt/metricguard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -p:PublishSingleFile=true -p:PublishReadyToRun=true -o /tmp/mg-cs-ssa-publish 2>&1 \
  && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo 'WARN: cs ssa build failed'

# Clone repos
mkdir -p /repos
${CLONE_CMDS}

# Run scans
mkdir -p /results
cd /opt/metricguard
export PATH=\$PATH:/usr/local/go/bin
${SCAN_CMDS}

# Upload results to S3
aws s3 sync /results/ s3://${S3_BUCKET}/${ROUND}/shard-${SHARD_LABEL}/ --region ${REGION}

# Write DONE marker
echo "$(date -u) ${SHARD_LABEL} DONE — ${SIZE} repos" | aws s3 cp - s3://${S3_BUCKET}/${ROUND}/shard-${SHARD_LABEL}/_DONE --region ${REGION}

echo "=== SHARD ${SHARD_LABEL} COMPLETE ==="
shutdown -h now
USERDATA_EOF
)

  ENCODED_USERDATA=$(echo "$USERDATA" | base64)

  INSTANCE_ID=$(aws ec2 run-instances \
    --region "${REGION}" \
    --image-id "${AMI_ID}" \
    --instance-type "${INSTANCE_TYPE}" \
    --key-name "${KEY_NAME}" \
    --security-group-ids "${SECURITY_GROUP}" \
    --subnet-id "${SUBNET_ID}" \
    --iam-instance-profile "Arn=${IAM_PROFILE}" \
    --user-data "${ENCODED_USERDATA}" \
    --instance-market-options '{"MarketType":"spot","SpotOptions":{"SpotInstanceType":"one-time"}}' \
    --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":100,"VolumeType":"gp3","DeleteOnTermination":true}}]' \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-rescue-${SHARD_LABEL}},{Key=Round,Value=${ROUND}},{Key=Shard,Value=${SHARD_LABEL}},{Key=Wave,Value=5-rescue}]" \
    --query 'Instances[0].InstanceId' \
    --output text)

  INSTANCE_IDS+=("$INSTANCE_ID")
  INSTANCE_SHARDS+=("$SHARD_LABEL")
  echo "Rescue Shard ${SHARD_LABEL}: repos ${START}-${END} (${SIZE} repos)"
  echo "  Launched: ${INSTANCE_ID}"
done

echo ""
echo "All ${NUM_SHARDS} rescue instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Wave 5 RESCUE (${NUM_SHARDS} shards)"
echo "  28 repos | Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB ARM64)"
echo "  Cost: ~$0.45/hr each (spot) = ~$2.25/hr total"
echo "  Est. total cost: ~$6-9 (2-3hr avg run)"
echo "================================================================"
echo ""

ALL_IDS="${INSTANCE_IDS[*]}"
for ((i=0; i<NUM_SHARDS; i++)); do
  LABEL="${INSTANCE_SHARDS[$i]}"
  ID="${INSTANCE_IDS[$i]}"
  IP=$(aws ec2 describe-instances --region "${REGION}" --instance-ids "${ID}" \
    --query "Reservations[0].Instances[0].PublicIpAddress" --output text 2>/dev/null || echo "pending")
  echo "  Rescue ${LABEL}: ${ID} — ${IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/metricguard-benchmark.pem ec2-user@${IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-shard-${LABEL}-w5.log"
  echo ""
done

echo "Check completion: aws s3 ls s3://${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${ALL_IDS}"
