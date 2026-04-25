#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — FN Sweep: SMALL/MEDIUM repos (234 repos)
# All 164 repos from active scan + 70 new repos with high TP probability
# Purpose: find false negatives — repos we may be missing true dangers in
# Uses c7g.12xlarge (48 vCPU, 96GB RAM) — standard parallelism
# 20 shards × 48 vCPU = 960 vCPU total
# Est. wall time: ~120-150min
# Usage: bash scripts/ec2/open_ec2_fn_sweep.sh [round_number]
#
# New repos (70) sourced from:
#   - scripts/more_repos.txt (not yet in active scan)
#   - scripts/round1_oss_repos.txt (high-TP repos not yet in active scan)
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=21                  # 21 shards (20 LPT-balanced + 1 recovery shard)
WORKERS=45                     # 48 cores, 45 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-${MG_SCAN_ROUND:-round63}}"
SCAN_TIMEOUT=3600              # 1 hour per repo
DISK_SIZE=400                  # 400GB

# ──────────────────────────────────────────────────────────────────
# 197 repos: 191 LPT-balanced across 20 shards + S21 recovery (6 restored)
# Removed: next.js, kong, playframework, rocksdb (0 TD+NR R58-R62)
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # S1 (1 repo, 2458 findings)
  "https://github.com/apache/doris.git"

  # S2 (4 repos)
  "https://github.com/zeromicro/go-zero.git"
  "https://github.com/rancher/rancher.git"
  "https://github.com/ansible/awx.git"
  "https://github.com/surrealdb/surrealdb.git"

  # S3 (8 repos)
  "https://github.com/milvus-io/milvus.git"
  "https://github.com/istio/istio.git"
  "https://github.com/m3db/m3.git"
  "https://github.com/mastodon/mastodon.git"
  "https://github.com/apache/dubbo.git"
  "https://github.com/traefik/traefik.git"
  "https://github.com/cert-manager/cert-manager.git"
  "https://github.com/cri-o/cri-o.git"

  # S4 (8 repos)
  "https://github.com/akka/akka.git"
  "https://github.com/alibaba/nacos.git"
  "https://github.com/SonarSource/sonarqube.git"
  "https://github.com/frappe/frappe.git"
  "https://github.com/spiffe/spire.git"
  "https://github.com/argoproj/argo-events.git"
  "https://github.com/influxdata/kapacitor.git"
  "https://github.com/symfony/symfony.git"

  # S5 (10 repos)
  "https://github.com/Odoo/odoo.git"
  "https://github.com/grafana/loki.git"
  "https://github.com/pulumi/pulumi.git"
  "https://github.com/apache/pulsar.git"
  "https://github.com/volcano-sh/volcano.git"
  "https://github.com/apache/solr.git"
  "https://github.com/external-secrets/external-secrets.git"
  "https://github.com/reactor/reactor-core.git"
  "https://github.com/loft-sh/vcluster.git"
  "https://github.com/kedro-org/kedro.git"

  # S6 (10 repos)
  "https://github.com/apache/spark.git"
  "https://github.com/TryGhost/Ghost.git"
  "https://github.com/keda-io/keda.git"
  "https://github.com/apache/airflow.git"
  "https://github.com/openrewrite/rewrite.git"
  "https://github.com/resilience4j/resilience4j.git"
  "https://github.com/apache/samza.git"
  "https://github.com/wagtail/wagtail.git"
  "https://github.com/OpenFeign/feign.git"
  "https://github.com/apache/groovy.git"

  # S7 (9 repos) — next.js removed (0 TD+NR in R58-R62)
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/apache/pinot.git"
  "https://github.com/magento/magento2.git"
  "https://github.com/dragonflyoss/Dragonfly2.git"
  "https://github.com/minio/minio.git"
  "https://github.com/phoenixframework/phoenix.git"
  "https://github.com/matomo-org/matomo.git"
  "https://github.com/containerd/containerd.git"
  "https://github.com/apache/calcite.git"

  # S8 (10 repos)
  "https://github.com/n8n-io/n8n.git"
  "https://github.com/DataDog/dd-trace-py.git"
  "https://github.com/feast-dev/feast.git"
  "https://github.com/provectus/kafka-ui.git"
  "https://github.com/falcosecurity/falco.git"
  "https://github.com/line/armeria.git"
  "https://github.com/goharbor/harbor.git"
  "https://github.com/open-policy-agent/opa.git"
  "https://github.com/grpc/grpc-java.git"
  "https://github.com/alibaba/spring-cloud-alibaba.git"

  # S9 (10 repos)
  "https://github.com/grafana/mimir.git"
  "https://github.com/micrometer-metrics/micrometer.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/syncthing/syncthing.git"
  "https://github.com/trinodb/trino.git"
  "https://github.com/apache/ozone.git"
  "https://github.com/gradle/gradle.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/rook/rook.git"
  "https://github.com/meilisearch/meilisearch.git"

  # S10 (11 repos)
  "https://github.com/getsentry/sentry.git"
  "https://github.com/hashicorp/nomad.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/apache/nifi.git"
  "https://github.com/zulip/zulip.git"
  "https://github.com/projectcalico/calico.git"
  "https://github.com/linkerd/linkerd2.git"
  "https://github.com/kata-containers/kata-containers.git"
  "https://github.com/argoproj/argo-rollouts.git"
  "https://github.com/dapr/dapr.git"
  "https://github.com/rails/rails.git"

  # S11 (11 repos)
  "https://github.com/cortexproject/cortex.git"
  "https://github.com/hashicorp/consul.git"
  "https://github.com/envoyproxy/ratelimit.git"
  "https://github.com/mage-ai/mage-ai.git"
  "https://github.com/tikv/tikv.git"
  "https://github.com/hoppscotch/hoppscotch.git"
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/minio/mc.git"
  "https://github.com/open-telemetry/opentelemetry-java.git"
  "https://github.com/crossplane/crossplane.git"
  "https://github.com/debezium/debezium.git"

  # S12 (11 repos)
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/thanos-io/thanos.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/angular/angular-cli.git"
  "https://github.com/risingwavelabs/risingwave.git"
  "https://github.com/shopware/shopware.git"
  "https://github.com/dagster-io/dagster.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/home-assistant/core.git"
  "https://github.com/apache/shardingsphere.git"
  "https://github.com/helm/helm.git"

  # S13 (11 repos)
  "https://github.com/medusajs/medusa.git"
  "https://github.com/vectordotdev/vector.git"
  "https://github.com/mattermost/mattermost.git"
  "https://github.com/apache/iceberg.git"
  "https://github.com/grafana/alloy.git"
  "https://github.com/phoenixframework/phoenix_live_view.git"
  "https://github.com/distribution/distribution.git"
  "https://github.com/hibernate/hibernate-orm.git"
  "https://github.com/twitter/finagle.git"
  "https://github.com/great-expectations/great_expectations.git"
  "https://github.com/apache/rocketmq.git"

  # S14 (11 repos)
  "https://github.com/discourse/discourse.git"
  "https://github.com/cilium/cilium.git"
  "https://github.com/DataDog/datadog-agent.git"
  "https://github.com/RocketChat/Rocket.Chat.git"
  "https://github.com/MaterializeInc/materialize.git"
  "https://github.com/hashicorp/boundary.git"
  "https://github.com/metallb/metallb.git"
  "https://github.com/argoproj/argo-workflows.git"
  "https://github.com/open-telemetry/opentelemetry-collector.git"
  "https://github.com/hashicorp/serf.git"
  "https://github.com/freeCodeCamp/freeCodeCamp.git"

  # S15 (12 repos)
  "https://github.com/weaviate/weaviate.git"
  "https://github.com/NuGet/NuGetGallery.git"
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/dotnet/aspire.git"
  "https://github.com/neondatabase/neon.git"
  "https://github.com/etcd-io/etcd.git"
  "https://github.com/SeldonIO/seldon-core.git"
  "https://github.com/caddyserver/caddy.git"
  "https://github.com/App-vNext/Polly.git"
  "https://github.com/dexidp/dex.git"
  "https://github.com/kubeedge/kubeedge.git"

  # S16 (11 repos)
  "https://github.com/grafana/tempo.git"
  "https://github.com/elixir-ecto/ecto_sql.git"
  "https://github.com/apache/beam.git"
  "https://github.com/gitea/gitea.git"
  "https://github.com/supabase/supabase.git"
  "https://github.com/vitessio/vitess.git"
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/spring-projects/spring-security.git"
  "https://github.com/camunda/camunda-bpm-platform.git"
  "https://github.com/dropwizard/dropwizard.git"
  "https://github.com/open-telemetry/opentelemetry-go.git"

  # S17 (11 repos)
  "https://github.com/electric-sql/electric.git"
  "https://github.com/Budibase/budibase.git"
  "https://github.com/prometheus/client_golang.git"
  "https://github.com/hashicorp/vault.git"
  "https://github.com/eclipse/jetty.project.git"
  "https://github.com/argoproj/argo-cd.git"
  "https://github.com/hashicorp/terraform.git"
  "https://github.com/jaegertracing/jaeger.git"
  "https://github.com/grafana/k6.git"
  "https://github.com/dashbitco/broadway.git"
  "https://github.com/AppMetrics/AppMetrics.git"

  # S18 (11 repos)
  "https://github.com/appsmithorg/appsmith.git"
  "https://github.com/thingsboard/thingsboard.git"
  "https://github.com/keycloak/keycloak.git"
  "https://github.com/Quartznet/quartznet.git"
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/prometheus/prometheus.git"
  "https://github.com/apache/hive.git"
  "https://github.com/coredns/coredns.git"
  "https://github.com/vllm-project/vllm.git"
  "https://github.com/k3s-io/k3s.git"
  "https://github.com/containers/podman.git"

  # S19 (10 repos) — playframework removed (0 TD+NR in R58-R62)
  "https://github.com/aptos-labs/aptos-core.git"
  "https://github.com/pingcap/tidb.git"
  "https://github.com/DataDog/integrations-core.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/firefly-iii/firefly-iii.git"
  "https://github.com/payloadcms/payload.git"
  "https://github.com/supabase/supavisor.git"
  "https://github.com/wildfly/wildfly.git"
  "https://github.com/siderolabs/talos.git"
  "https://github.com/questdb/questdb.git"

  # S20 (11 repos)
  "https://github.com/bitwarden/clients.git"
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"
  "https://github.com/prestodb/presto.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/buildbot/buildbot.git"
  "https://github.com/paritytech/polkadot-sdk.git"
  "https://github.com/pomerium/pomerium.git"
  "https://github.com/redwoodjs/redwood.git"
  "https://github.com/Netflix/zuul.git"
  "https://github.com/cilium/tetragon.git"
  "https://github.com/open-telemetry/opentelemetry-python.git"

  # ── Restored repos (wrongly removed in R63) ───────────────────────
  "https://github.com/MassTransit/MassTransit.git"
  "https://github.com/ToolJet/ToolJet.git"
  "https://github.com/certbot/certbot.git"
  "https://github.com/gruntwork-io/terragrunt.git"
  "https://github.com/plausible/analytics.git"
  "https://github.com/saltstack/salt.git"
)

# Basenames that appear more than once and need org-prefix to avoid collisions
COLLISION_NAMES="server cli core kit sdk analytics"

TOTAL_REPOS=${#REPOS[@]}
# LPT-balanced shard sizes (S1-S20) + S21 recovery shard (6 restored repos)
# S2: 4 (rocksdb removed), S4: 8 (kong removed), S7: 9 (next.js removed), S19: 10 (playframework removed)
SHARD_SIZES=(1 4 8 8 10 10 9 10 10 11 11 11 11 11 12 11 11 11 10 11 6)
# Cumulative start indices for each shard
SHARD_STARTS=(0 1 5 13 21 31 41 50 60 70 81 92 103 114 125 137 148 159 170 180 191)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard FN SWEEP Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (20 LPT-balanced + S21 recovery)"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~120-150min"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────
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

# ──────────────────────────────────────────────────────────────────
# Launch shards
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS
declare -a FAILED_SHARDS

for SHARD in $(seq 1 $NUM_SHARDS); do
  idx=$(( SHARD - 1 ))
  START_IDX=${SHARD_STARTS[$idx]}
  END_IDX=$(( START_IDX + SHARD_SIZES[$idx] ))
  SHARD_COUNT=${SHARD_SIZES[$idx]}

  if [ $SHARD_COUNT -le 0 ]; then
    echo "Shard S${SHARD}: SKIPPED (no repos)"
    continue
  fi

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Shard S${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-fn.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — FN SWEEP Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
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
REGION="us-east-1"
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

echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="server cli core kit sdk analytics"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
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
echo "=== Starting FN SWEEP shard S${SHARD} scan ==="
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
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_S${SHARD}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "=== WARNING: No reports found! ==="
  ls -la /opt/MetricGuard/Reports/ 2>/dev/null
  echo "SHARD_S${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== FN SWEEP Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-fn-S${SHARD}},{Key=Round,Value=${ROUND}}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    FAILED_SHARDS+=("$SHARD")
  fi
done

if [ ${#FAILED_SHARDS[@]} -gt 0 ]; then
  echo ""
  echo "WARNING: ${#FAILED_SHARDS[@]} shards failed to launch: ${FAILED_SHARDS[*]}"
fi

echo ""
echo "All ${NUM_SHARDS} FN SWEEP instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — FN Sweep (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB ARM64)"
echo "  Cost: ~\$0.45/hr each (spot) = ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45" | bc))/hr total"
echo "  Est. total cost: ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45 * 2.5" | bc)) (150min run)"
echo "================================================================"

ACTUAL_SHARDS=${#INSTANCE_IDS[@]}

declare -a SHARD_IPS
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  SHARD_IPS[$i]="$PUBLIC_IP"
  echo ""
  echo "  Shard S${SHARD}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH: ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-fn.log"
done

echo ""
echo "Tail live logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  Shard S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-fn.log\""
done

echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
