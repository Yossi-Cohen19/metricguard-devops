#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Launch EC2 for SMALL/MEDIUM repos (164 repos)
# Combined from active-findings (36 repos) + wave2 (128 repos), large repos excluded
# Uses c7g.12xlarge (48 vCPU, 96GB RAM) — standard parallelism
# 15 shards × 48 vCPU = 720 vCPU total
# Est. wall time: ~90-120min
# Usage: bash scripts/ec2/open_ec2_small_scan.sh [round_number]
#
# Excluded (moved to open_ec2_large_scan.sh):
#   active-findings: grafana, kubernetes, tensorflow, gitlabhq, ray, flink,
#     hadoop, spring-framework, cockroach, dotnet/runtime, vscode, elasticsearch,
#     maui, aspnetcore, spring-boot, cassandra, kafka
#   wave2: azure-sdk-for-net, backstage, kibana, camel, posthog, quarkus
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=14                  # 14 shards for 164 repos (~12 each)
WORKERS=45                     # 48 cores, 45 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-round58}"
SCAN_TIMEOUT=3600              # 1 hour per repo — sufficient for small/medium repos
DISK_SIZE=400                  # 400GB

# ──────────────────────────────────────────────────────────────────
# 164 repos: 36 from active-findings + 128 from wave2 (large repos excluded)
# IMPORTANT: repos are interleaved so each shard (SHARD_SIZE=12) gets 2-3 heavy
# active-findings repos rather than front-loading them in S1-S3.
# Pattern: each block of 12 = 2-3 active-findings + 9-10 wave2 repos.
# Est. shard times: S1≈6500s, S2-S8≈4000-5500s, S9-S14≈3000-3500s
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── S1 (~6500s): 3 heaviest active + 9 wave ──────────────────────
  "https://github.com/apache/airflow.git"              # ~1500s Python
  "https://github.com/getsentry/sentry.git"            # ~1500s Python
  "https://github.com/vllm-project/vllm.git"           # ~1200s Python
  "https://github.com/go-kit/kit.git"
  "https://github.com/prometheus/client_python.git"
  "https://github.com/prometheus/client_golang.git"
  "https://github.com/phoenixframework/phoenix_live_view.git"
  "https://github.com/wagtail/wagtail.git"
  "https://github.com/caddyserver/caddy.git"
  "https://github.com/saltstack/salt.git"
  "https://github.com/DataDog/dd-trace-py.git"
  "https://github.com/dragonflyoss/Dragonfly2.git"
  # ── S2 (~5500s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/vercel/next.js.git"              # ~1200s TypeScript/JS
  "https://github.com/apache/pulsar.git"               # ~1200s Java
  "https://github.com/mattermost/mattermost.git"       # ~1000s Go+TypeScript
  "https://github.com/supabase/supavisor.git"
  "https://github.com/distribution/distribution.git"
  "https://github.com/App-vNext/Polly.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/argoproj/argo-events.git"
  "https://github.com/frappe/frappe.git"
  "https://github.com/grafana/tempo.git"
  "https://github.com/metallb/metallb.git"
  "https://github.com/wandb/wandb.git"
  # ── S3 (~5000s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/DataDog/datadog-agent.git"       # ~1000s Go
  "https://github.com/keycloak/keycloak.git"           # ~1000s Java
  "https://github.com/milvus-io/milvus.git"            # ~800s  Go+C++
  "https://github.com/reactor/reactor-core.git"
  "https://github.com/rook/rook.git"
  "https://github.com/bentoml/BentoML.git"
  "https://github.com/envoyproxy/ratelimit.git"
  "https://github.com/elixir-nx/nx.git"
  "https://github.com/great-expectations/great_expectations.git"
  "https://github.com/hashicorp/serf.git"
  "https://github.com/certbot/certbot.git"
  "https://github.com/dashbitco/broadway.git"
  # ── S4 (~4500s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/cilium/cilium.git"               # ~700s  Go
  "https://github.com/rancher/rancher.git"             # ~700s  Go
  "https://github.com/istio/istio.git"                 # ~700s  Go
  "https://github.com/apache/shardingsphere.git"
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/DataDog/integrations-core.git"
  "https://github.com/minio/mc.git"
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"
  "https://github.com/k3s-io/k3s.git"
  # ── S5 (~4000s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/directus/directus.git"           # ~600s  TypeScript
  "https://github.com/supabase/supabase.git"           # ~600s  TypeScript
  "https://github.com/TryGhost/Ghost.git"              # ~500s  JavaScript
  "https://github.com/cert-manager/cert-manager.git"
  "https://github.com/spiffe/spire.git"
  "https://github.com/wildfly/wildfly.git"
  "https://github.com/neondatabase/neon.git"
  "https://github.com/aptos-labs/aptos-core.git"
  "https://github.com/grafana/loki.git"
  "https://github.com/electric-sql/electric.git"
  "https://github.com/feast-dev/feast.git"
  "https://github.com/cortexproject/cortex.git"
  # ── S6 (~3800s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/grafana/k6.git"                  # ~500s  Go+JS
  "https://github.com/hashicorp/vault.git"             # ~500s  Go
  "https://github.com/hashicorp/nomad.git"             # ~500s  Go
  "https://github.com/medusajs/medusa.git"
  "https://github.com/line/armeria.git"
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/dropwizard/dropwizard.git"
  "https://github.com/volcano-sh/volcano.git"
  "https://github.com/zulip/zulip.git"
  "https://github.com/appsmithorg/appsmith.git"
  "https://github.com/dagster-io/dagster.git"
  # ── S7 (~3600s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/hashicorp/consul.git"            # ~500s  Go
  "https://github.com/apache/samza.git"                # ~400s  Java
  "https://github.com/linkerd/linkerd2.git"            # ~400s  Go+Rust
  "https://github.com/paritytech/polkadot-sdk.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/micrometer-metrics/micrometer.git"
  "https://github.com/home-assistant/core.git"
  "https://github.com/openrewrite/rewrite.git"
  "https://github.com/siderolabs/talos.git"
  "https://github.com/argoproj/argo-workflows.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/SeldonIO/seldon-core.git"
  # ── S8 (~3400s): 3 active + 9 wave ───────────────────────────────
  "https://github.com/argoproj/argo-cd.git"            # ~400s  Go
  "https://github.com/etcd-io/etcd.git"                # ~400s  Go
  "https://github.com/prometheus/prometheus.git"       # ~400s  Go
  "https://github.com/MassTransit/MassTransit.git"
  "https://github.com/projectcalico/calico.git"
  "https://github.com/grpc/grpc-java.git"
  "https://github.com/alibaba/nacos.git"
  "https://github.com/prestodb/presto.git"
  "https://github.com/gitea/gitea.git"
  "https://github.com/Netflix/zuul.git"
  "https://github.com/vectordotdev/vector.git"
  "https://github.com/apache/beam.git"
  # ── S9 (~3200s): 2 active + 10 wave ──────────────────────────────
  "https://github.com/crossplane/crossplane.git"       # ~400s  Go
  "https://github.com/containerd/containerd.git"       # ~400s  Go
  "https://github.com/goharbor/harbor.git"
  "https://github.com/kata-containers/kata-containers.git"
  "https://github.com/jaegertracing/jaeger.git"
  "https://github.com/NuGet/NuGetGallery.git"
  "https://github.com/zeromicro/go-zero.git"
  "https://github.com/apache/doris.git"
  "https://github.com/Odoo/odoo.git"
  "https://github.com/thanos-io/thanos.git"
  "https://github.com/Budibase/budibase.git"
  "https://github.com/cilium/tetragon.git"
  # ── S10 (~3100s): 2 active + 10 wave ─────────────────────────────
  "https://github.com/traefik/traefik.git"             # ~400s  Go
  "https://github.com/external-secrets/external-secrets.git" # ~300s Go
  "https://github.com/ansible/awx.git"
  "https://github.com/Quartznet/quartznet.git"
  "https://github.com/dotnet/aspire.git"
  "https://github.com/apache/ozone.git"
  "https://github.com/dapr/dapr.git"
  "https://github.com/open-telemetry/opentelemetry-collector.git"
  "https://github.com/hoppscotch/hoppscotch.git"
  "https://github.com/apache/dubbo.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/grafana/alloy.git"
  # ── S11 (~3000s): 2 active + 10 wave ─────────────────────────────
  "https://github.com/argoproj/argo-rollouts.git"      # ~300s  Go
  "https://github.com/hashicorp/boundary.git"          # ~300s  Go
  "https://github.com/resilience4j/resilience4j.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/apache/iceberg.git"
  "https://github.com/pingcap/tidb.git"
  "https://github.com/angular/angular-cli.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/OpenFeign/feign.git"
  "https://github.com/RocketChat/Rocket.Chat.git"
  "https://github.com/payloadcms/payload.git"
  "https://github.com/mage-ai/mage-ai.git"
  # ── S12 (~3000s): 2 active + 10 wave ─────────────────────────────
  "https://github.com/pomerium/pomerium.git"           # ~300s  Go
  "https://github.com/dexidp/dex.git"                  # ~300s  Go
  "https://github.com/MaterializeInc/materialize.git"
  "https://github.com/influxdata/kapacitor.git"
  "https://github.com/open-policy-agent/opa.git"
  "https://github.com/apache/pinot.git"
  "https://github.com/risingwavelabs/risingwave.git"
  "https://github.com/apache/nifi.git"
  "https://github.com/vitessio/vitess.git"
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"
  "https://github.com/loft-sh/vcluster.git"
  "https://github.com/SonarSource/sonarqube.git"
  # ── S13 (~2900s): 2 active + 10 wave ─────────────────────────────
  "https://github.com/minio/minio.git"                 # ~300s  Go
  "https://github.com/meilisearch/meilisearch.git"     # ~300s  Rust
  "https://github.com/apache/hive.git"
  "https://github.com/apache/solr.git"
  "https://github.com/apache/rocketmq.git"
  "https://github.com/freeCodeCamp/freeCodeCamp.git"
  "https://github.com/bitwarden/clients.git"
  "https://github.com/thingsboard/thingsboard.git"
  "https://github.com/n8n-io/n8n.git"
  "https://github.com/redwoodjs/redwood.git"
  "https://github.com/m3db/m3.git"
  "https://github.com/grafana/mimir.git"
  # ── S14 (~2600s): 2 active + 6 wave (last shard, shorter) ────────
  "https://github.com/coredns/coredns.git"             # ~300s  Go
  "https://github.com/syncthing/syncthing.git"         # ~300s  Go
  "https://github.com/tikv/tikv.git"
  "https://github.com/ToolJet/ToolJet.git"
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/weaviate/weaviate.git"
  "https://github.com/AppMetrics/AppMetrics.git"
)

# Basenames that appear more than once and need org-prefix to avoid collisions
COLLISION_NAMES="server cli core kit"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZE=$(( (TOTAL_REPOS + NUM_SHARDS - 1) / NUM_SHARDS ))

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard SMALL/MEDIUM REPOS Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (~${SHARD_SIZE} each)"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo"
echo "  S3 output: ${S3_BUCKET}/${ROUND}-small/"
echo "  Est. wall time: ~100-130min"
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
  START_IDX=$(( (SHARD - 1) * SHARD_SIZE ))
  END_IDX=$(( START_IDX + SHARD_SIZE ))
  if [ $END_IDX -gt $TOTAL_REPOS ]; then
    END_IDX=$TOTAL_REPOS
  fi
  SHARD_COUNT=$(( END_IDX - START_IDX ))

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
exec > /var/log/metricguard-shard-S${SHARD}.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — SMALL/MEDIUM Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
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

COLLISION_NAMES="server cli core kit"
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
echo "=== Starting SMALL/MEDIUM shard S${SHARD} scan ==="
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
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}-small/shard-S${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_S${SHARD}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "=== WARNING: No reports found! ==="
  ls -la /opt/MetricGuard/Reports/ 2>/dev/null
  echo "SHARD_S${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}-small/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== SMALL/MEDIUM Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-small-S${SHARD}},{Key=Round,Value=${ROUND}}]" \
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
echo "All ${NUM_SHARDS} SMALL/MEDIUM instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Small/Medium Repos Scan (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB ARM64)"
echo "  Cost: ~\$0.45/hr each (spot) = ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45" | bc))/hr total"
echo "  Est. total cost: ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45 * 2.0" | bc)) (120min run)"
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
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}.log"
done

echo ""
echo "Tail live logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  Shard S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}.log\""
done

echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}-small/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
