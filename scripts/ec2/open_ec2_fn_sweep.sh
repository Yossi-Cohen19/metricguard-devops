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
NUM_SHARDS=20                  # 20 shards for 234 repos (~12 each)
WORKERS=45                     # 48 cores, 45 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-${MG_SCAN_ROUND:-round63}}"
SCAN_TIMEOUT=3600              # 1 hour per repo
DISK_SIZE=400                  # 400GB

# ──────────────────────────────────────────────────────────────────
# 234 repos: 164 existing (from open_ec2_small_scan.sh) + 70 new
# Sharding: sequential split, ~12 repos per shard
# New repos are appended at the end (S15-S20)
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── EXISTING 164 repos (from open_ec2_small_scan.sh) ─────────────

  # S1 (existing heaviest)
  "https://github.com/apache/airflow.git"
  "https://github.com/getsentry/sentry.git"
  "https://github.com/vllm-project/vllm.git"
  "https://github.com/go-kit/kit.git"
  "https://github.com/prometheus/client_python.git"
  "https://github.com/prometheus/client_golang.git"
  "https://github.com/phoenixframework/phoenix_live_view.git"
  "https://github.com/wagtail/wagtail.git"
  "https://github.com/caddyserver/caddy.git"
  "https://github.com/saltstack/salt.git"
  "https://github.com/DataDog/dd-trace-py.git"
  "https://github.com/dragonflyoss/Dragonfly2.git"

  # S2
  "https://github.com/vercel/next.js.git"
  "https://github.com/apache/pulsar.git"
  "https://github.com/mattermost/mattermost.git"
  "https://github.com/supabase/supavisor.git"
  "https://github.com/distribution/distribution.git"
  "https://github.com/App-vNext/Polly.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/argoproj/argo-events.git"
  "https://github.com/frappe/frappe.git"
  "https://github.com/grafana/tempo.git"
  "https://github.com/metallb/metallb.git"
  "https://github.com/wandb/wandb.git"

  # S3
  "https://github.com/DataDog/datadog-agent.git"
  "https://github.com/keycloak/keycloak.git"
  "https://github.com/milvus-io/milvus.git"
  "https://github.com/reactor/reactor-core.git"
  "https://github.com/rook/rook.git"
  "https://github.com/bentoml/BentoML.git"
  "https://github.com/envoyproxy/ratelimit.git"
  "https://github.com/elixir-nx/nx.git"
  "https://github.com/great-expectations/great_expectations.git"
  "https://github.com/hashicorp/serf.git"
  "https://github.com/certbot/certbot.git"
  "https://github.com/dashbitco/broadway.git"

  # S4
  "https://github.com/cilium/cilium.git"
  "https://github.com/rancher/rancher.git"
  "https://github.com/istio/istio.git"
  "https://github.com/apache/shardingsphere.git"
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/DataDog/integrations-core.git"
  "https://github.com/minio/mc.git"
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"
  "https://github.com/k3s-io/k3s.git"

  # S5
  "https://github.com/directus/directus.git"
  "https://github.com/supabase/supabase.git"
  "https://github.com/TryGhost/Ghost.git"
  "https://github.com/cert-manager/cert-manager.git"
  "https://github.com/spiffe/spire.git"
  "https://github.com/wildfly/wildfly.git"
  "https://github.com/neondatabase/neon.git"
  "https://github.com/aptos-labs/aptos-core.git"
  "https://github.com/grafana/loki.git"
  "https://github.com/electric-sql/electric.git"
  "https://github.com/feast-dev/feast.git"
  "https://github.com/cortexproject/cortex.git"

  # S6
  "https://github.com/grafana/k6.git"
  "https://github.com/hashicorp/vault.git"
  "https://github.com/hashicorp/nomad.git"
  "https://github.com/medusajs/medusa.git"
  "https://github.com/line/armeria.git"
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/dropwizard/dropwizard.git"
  "https://github.com/volcano-sh/volcano.git"
  "https://github.com/zulip/zulip.git"
  "https://github.com/appsmithorg/appsmith.git"
  "https://github.com/dagster-io/dagster.git"

  # S7
  "https://github.com/hashicorp/consul.git"
  "https://github.com/apache/samza.git"
  "https://github.com/linkerd/linkerd2.git"
  "https://github.com/paritytech/polkadot-sdk.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/micrometer-metrics/micrometer.git"
  "https://github.com/home-assistant/core.git"
  "https://github.com/openrewrite/rewrite.git"
  "https://github.com/siderolabs/talos.git"
  "https://github.com/argoproj/argo-workflows.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/SeldonIO/seldon-core.git"

  # S8
  "https://github.com/argoproj/argo-cd.git"
  "https://github.com/etcd-io/etcd.git"
  "https://github.com/prometheus/prometheus.git"
  "https://github.com/MassTransit/MassTransit.git"
  "https://github.com/projectcalico/calico.git"
  "https://github.com/grpc/grpc-java.git"
  "https://github.com/alibaba/nacos.git"
  "https://github.com/prestodb/presto.git"
  "https://github.com/gitea/gitea.git"
  "https://github.com/Netflix/zuul.git"
  "https://github.com/vectordotdev/vector.git"
  "https://github.com/apache/beam.git"

  # S9
  "https://github.com/crossplane/crossplane.git"
  "https://github.com/containerd/containerd.git"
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

  # S10
  "https://github.com/traefik/traefik.git"
  "https://github.com/external-secrets/external-secrets.git"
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

  # S11
  "https://github.com/argoproj/argo-rollouts.git"
  "https://github.com/hashicorp/boundary.git"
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

  # S12
  "https://github.com/pomerium/pomerium.git"
  "https://github.com/dexidp/dex.git"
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

  # S13
  "https://github.com/minio/minio.git"
  "https://github.com/meilisearch/meilisearch.git"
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

  # S14
  "https://github.com/coredns/coredns.git"
  "https://github.com/syncthing/syncthing.git"
  "https://github.com/tikv/tikv.git"
  "https://github.com/ToolJet/ToolJet.git"
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/weaviate/weaviate.git"
  "https://github.com/AppMetrics/AppMetrics.git"

  # ── NEW 70 repos (not in active scan, high TP probability) ────────

  # S14 continued / S15: Go — infra/metrics-heavy
  "https://github.com/keda-io/keda.git"              # event-driven autoscaling, custom metrics
  "https://github.com/knative/serving.git"           # serverless, Knative metrics
  "https://github.com/fluxcd/flux2.git"              # GitOps, Flux metrics
  "https://github.com/tektoncd/pipeline.git"         # CI/CD, Tekton metrics
  "https://github.com/moby/moby.git"                 # Docker engine, runtime metrics

  # S15: Go continued
  "https://github.com/helm/helm.git"                 # Kubernetes package manager
  "https://github.com/hashicorp/terraform.git"       # IaC, provider metrics
  "https://github.com/pulumi/pulumi.git"             # IaC + Go/TS metrics
  "https://github.com/containers/podman.git"         # container runtime
  "https://github.com/cri-o/cri-o.git"              # container runtime interface
  "https://github.com/open-telemetry/opentelemetry-go.git"   # OTel Go SDK examples
  "https://github.com/gruntwork-io/terragrunt.git"   # Terraform wrapper

  # S16: Java/Scala — metrics-heavy frameworks
  "https://github.com/apache/spark.git"              # distributed compute, Spark metrics
  "https://github.com/trinodb/trino.git"             # distributed SQL, JMX metrics
  "https://github.com/akka/akka.git"                 # actor framework, Akka metrics
  "https://github.com/twitter/finagle.git"           # microservice, Finagle stats
  "https://github.com/spring-projects/spring-security.git"  # auth, Spring metrics
  "https://github.com/questdb/questdb.git"           # time-series DB, metrics
  "https://github.com/elastic/logstash.git"          # log pipeline, JMX metrics
  "https://github.com/playframework/playframework.git" # Scala/Java web, Play metrics
  "https://github.com/open-telemetry/opentelemetry-java.git"  # OTel Java SDK
  "https://github.com/gradle/gradle.git"             # build tool, Gradle metrics
  "https://github.com/provectus/kafka-ui.git"        # Kafka UI, Java metrics
  "https://github.com/camunda/camunda-bpm-platform.git"  # BPM, Camunda metrics

  # S17: Java continued + TypeScript/JavaScript
  "https://github.com/alibaba/spring-cloud-alibaba.git"  # Spring Cloud, metrics
  "https://github.com/debezium/debezium.git"         # CDC, Debezium metrics
  "https://github.com/eclipse/jetty.project.git"    # HTTP server, Jetty metrics
  "https://github.com/hibernate/hibernate-orm.git"  # ORM, Hibernate statistics
  "https://github.com/apache/calcite.git"           # SQL framework, metrics
  "https://github.com/apache/maven.git"             # build tool, Maven metrics
  "https://github.com/nestjs/nest.git"              # Node.js framework, metrics
  "https://github.com/open-telemetry/opentelemetry-js.git"    # OTel JS SDK
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"  # OTel JS contrib
  "https://github.com/elastic/apm-agent-nodejs.git" # APM agent, metric labels
  "https://github.com/timescale/timescaledb.git"    # time-series DB extension
  "https://github.com/Kong/kong.git"                # API gateway, Kong metrics

  # S18: Python + C# + Rust
  "https://github.com/celery/celery.git"            # task queue, Celery metrics
  "https://github.com/open-telemetry/opentelemetry-python.git"  # OTel Python SDK
  "https://github.com/Netflix/metaflow.git"         # ML platform, metadata
  "https://github.com/Netflix/dispatch.git"         # incident mgmt, Python metrics
  "https://github.com/Lightning-AI/pytorch-lightning.git"  # ML, trainer metrics
  "https://github.com/huggingface/transformers.git" # ML, training metrics
  "https://github.com/bitwarden/server.git"         # C# backend, metrics
  "https://github.com/dotnet/efcore.git"            # C# ORM, diagnostics
  "https://github.com/jellyfin/jellyfin.git"        # C# media server, metrics
  "https://github.com/StackExchange/StackExchange.Redis.git"  # C# Redis client
  "https://github.com/microsoft/garnet.git"         # C# cache server, metrics
  "https://github.com/dotnet/diagnostics.git"       # .NET diagnostics tools

  # S19: Rust + C/C++ + Ruby + Groovy
  "https://github.com/qdrant/qdrant.git"            # vector DB, Rust metrics
  "https://github.com/quickwit-oss/quickwit.git"    # search engine, metrics
  "https://github.com/surrealdb/surrealdb.git"      # multi-model DB, metrics
  "https://github.com/cloudflare/pingora.git"       # Rust proxy, metrics
  "https://github.com/facebook/rocksdb.git"         # C++ storage engine, stats
  "https://github.com/falcosecurity/falco.git"      # C/C++ security, metrics
  "https://github.com/rails/rails.git"              # Ruby web framework
  "https://github.com/discourse/discourse.git"      # Ruby forum, Discourse metrics
  "https://github.com/mastodon/mastodon.git"        # Ruby social, Sidekiq metrics
  "https://github.com/apache/groovy.git"            # Groovy language, build metrics
  "https://github.com/kubeedge/kubeedge.git"        # Go edge K8s, metrics
  "https://github.com/buildbot/buildbot.git"        # Python CI, build metrics

  # S20: PHP + Elixir + misc
  "https://github.com/nextcloud/server.git"         # PHP cloud, metrics
  "https://github.com/symfony/symfony.git"          # PHP framework, metrics
  "https://github.com/matomo-org/matomo.git"        # PHP analytics, custom dims
  "https://github.com/shopware/shopware.git"        # PHP e-commerce, metrics
  "https://github.com/phoenixframework/phoenix.git" # Elixir web, telemetry
  "https://github.com/plausible/analytics.git"      # Elixir analytics, metrics
  "https://github.com/elixir-ecto/ecto_sql.git"    # Elixir DB, telemetry events
  "https://github.com/kedro-org/kedro.git"          # Python ML pipeline, metrics
  "https://github.com/magento/magento2.git"         # PHP e-commerce, metrics
  "https://github.com/firefly-iii/firefly-iii.git"  # PHP finance, metrics
)

# Basenames that appear more than once and need org-prefix to avoid collisions
COLLISION_NAMES="server cli core kit sdk analytics"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZE=$(( (TOTAL_REPOS + NUM_SHARDS - 1) / NUM_SHARDS ))

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard FN SWEEP Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (~${SHARD_SIZE} each)"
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
