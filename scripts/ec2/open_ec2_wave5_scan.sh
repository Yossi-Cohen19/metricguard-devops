#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Wave 5 OSS Scan (200 repos)
# Sources: scripts/more_repos_5.txt (Wave 5 infra-scanner + Wave 6 lang-diversity)
# Wave 5: telegraf_scanner, yaml_scanner, sql_scanner, json_scanner, hcl_scanner
# Wave 6: Ruby, Kotlin, Scala, PHP, Elixir, Clojure, C++, Swift, HCL, TS, JS, Dart, Lua
# Uses c7g.12xlarge (48 vCPU, 96GB RAM) — ARM64 Graviton3
# 20 shards × 48 vCPU = 960 vCPU total
# Workers: 45 per shard
# Est. wall time: ~1-2hr (10 repos/shard, mostly config/infra repos)
# Shard layout:
#   S1  (10): Prometheus core exporters — yaml_scanner HIGH TP
#   S2  (10): prometheus-operator ecosystem — yaml_scanner VERY HIGH TP
#   S3  (10): prometheus-community + K8s metrics
#   S4  (10): K8s metrics end + Influx/Telegraf + Grafana start
#   S5  (10): Grafana ecosystem
#   S6  (10): VictoriaMetrics + OTel + SQL exporters
#   S7  (10): SQL/DB tools + Cloud monitoring AWS/Azure
#   S8  (10): Cloud monitoring GCP + Terraform CW + K8s operators DataDog/Elastic
#   S9  (10): K8s operators NR/Argo/Jaeger/Bitnami/Longhorn/OpenShift
#   S10 (10): Monitoring platforms: netdata/sensu/redis/pint/percona/steampipe
#   S11 (10): Monitoring platforms end + New observability platforms
#   S12 (10): New observability end + SQL tools + FP tests + Go gRPC/metrics
#   S13 (10): Go metrics libs + Rust databases/streaming
#   S14 (10): Rust end + Ruby metrics/queue
#   S15 (10): Kotlin gRPC/AWS + Scala ZIO/streaming
#   S16 (10): PHP e-commerce/ORM + Elixir + Clojure
#   S17 (10): C++ metrics/DBs + Java tracing/Micrometer
#   S18 (10): Swift + HCL Terraform tools
#   S19 (10): TypeScript edge/serverless + JavaScript analytics
#   S20 (10): C# distributed + Dart + Python AI/obs + Lua
# Usage: bash scripts/ec2/open_ec2_wave5_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=20  # 20 shards × 48 vCPU = 960 vCPU
WORKERS=45                     # 48 cores, 45 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-${MG_SCAN_ROUND:-round69}}"
SCAN_TIMEOUT=3600              # 1 hour per repo
DISK_SIZE=300                  # 300GB

# ──────────────────────────────────────────────────────────────────
# 200 repos across 20 shards (10 repos each)
# Sources: more_repos_5.txt (Wave 5 infra-scanner + Wave 6 lang-diversity)
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # S1 (10 repos) — Prometheus core exporters (yaml_scanner HIGH TP)
  "https://github.com/prometheus/node_exporter.git"
  "https://github.com/prometheus/alertmanager.git"
  "https://github.com/prometheus/blackbox_exporter.git"
  "https://github.com/prometheus/snmp_exporter.git"
  "https://github.com/prometheus/mysqld_exporter.git"
  "https://github.com/prometheus/pushgateway.git"
  "https://github.com/prometheus/statsd_exporter.git"
  "https://github.com/prometheus/jmx_exporter.git"
  "https://github.com/prometheus/haproxy_exporter.git"
  "https://github.com/prometheus-operator/prometheus-operator.git"

  # S2 (10 repos) — prometheus-operator ecosystem (yaml_scanner VERY HIGH TP)
  "https://github.com/prometheus-operator/kube-prometheus.git"
  "https://github.com/prometheus-community/helm-charts.git"
  "https://github.com/prometheus-community/postgres_exporter.git"
  "https://github.com/prometheus-community/json_exporter.git"
  "https://github.com/prometheus-community/elasticsearch_exporter.git"
  "https://github.com/prometheus-community/kafka_exporter.git"
  "https://github.com/prometheus-community/windows_exporter.git"
  "https://github.com/prometheus-community/collectd_exporter.git"
  "https://github.com/kubernetes/kube-state-metrics.git"
  "https://github.com/kubernetes-sigs/prometheus-adapter.git"

  # S3 (10 repos) — K8s metrics + Influx/Telegraf + Grafana start
  "https://github.com/kubernetes-sigs/metrics-server.git"
  "https://github.com/kubernetes-sigs/custom-metrics-apiserver.git"
  "https://github.com/kubernetes/autoscaler.git"
  "https://github.com/influxdata/telegraf-operator.git"
  "https://github.com/influxdata/community-templates.git"
  "https://github.com/influxdata/helm-charts.git"
  "https://github.com/influxdata/chronograf.git"
  "https://github.com/grafana/helm-charts.git"
  "https://github.com/grafana/jsonnet-libs.git"
  "https://github.com/grafana/agent.git"

  # S4 (10 repos) — Grafana ecosystem
  "https://github.com/grafana/grafonnet.git"
  "https://github.com/grafana/tanka.git"
  "https://github.com/grafana/k6-operator.git"
  "https://github.com/grafana/beyla.git"
  "https://github.com/grafana/synthetic-monitoring-agent.git"
  "https://github.com/grafana/dashboard-linter.git"
  "https://github.com/grafana/oncall.git"
  "https://github.com/grafana/grafana-ansible-collection.git"
  "https://github.com/VictoriaMetrics/operator.git"
  "https://github.com/VictoriaMetrics/helm-charts.git"

  # S5 (10 repos) — OTel + SQL exporters + sql/db migration tools
  "https://github.com/open-telemetry/opentelemetry-operator.git"
  "https://github.com/open-telemetry/opentelemetry-demo.git"
  "https://github.com/open-telemetry/opentelemetry-configuration.git"
  "https://github.com/burningalchemist/sql_exporter.git"
  "https://github.com/liquibase/liquibase.git"
  "https://github.com/flyway/flyway.git"
  "https://github.com/ariga/atlas.git"
  "https://github.com/dolthub/dolt.git"
  "https://github.com/metabase/metabase.git"
  "https://github.com/aws/amazon-cloudwatch-agent.git"

  # S6 (10 repos) — Cloud monitoring AWS/Azure/GCP
  "https://github.com/aws-observability/aws-otel-collector.git"
  "https://github.com/aws-observability/aws-for-fluent-bit.git"
  "https://github.com/aws-observability/observability-best-practices.git"
  "https://github.com/Azure/prometheus-collector.git"
  "https://github.com/Azure/azure-monitor-baseline-alerts.git"
  "https://github.com/GoogleCloudPlatform/monitoring-dashboard-samples.git"
  "https://github.com/GoogleCloudPlatform/prometheus-engine.git"
  "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"
  "https://github.com/cloudposse/terraform-aws-cloudwatch-alarms.git"
  "https://github.com/terraform-aws-modules/terraform-aws-cloudwatch.git"

  # S7 (10 repos) — K8s operators: DataDog + Elastic + NR + Argo + Jaeger
  "https://github.com/DataDog/datadog-operator.git"
  "https://github.com/DataDog/helm-charts.git"
  "https://github.com/DataDog/integrations-extras.git"
  "https://github.com/elastic/cloud-on-k8s.git"
  "https://github.com/newrelic/k8s-agents-operator.git"
  "https://github.com/newrelic/helm-charts.git"
  "https://github.com/argoproj-labs/argo-helm.git"
  "https://github.com/jaegertracing/helm-charts.git"
  "https://github.com/bitnami/charts.git"
  "https://github.com/longhorn/charts.git"

  # S8 (10 repos) — OpenShift + monitoring platforms
  "https://github.com/openshift/cluster-monitoring-operator.git"
  "https://github.com/netdata/netdata.git"
  "https://github.com/sensu/sensu-go.git"
  "https://github.com/oliver006/redis_exporter.git"
  "https://github.com/cloudflare/pint.git"
  "https://github.com/percona/pmm.git"
  "https://github.com/turbot/steampipe.git"
  "https://github.com/turbot/steampipe-plugin-aws.git"
  "https://github.com/turbot/steampipe-mod-aws-compliance.git"
  "https://github.com/google/mtail.git"

  # S9 (10 repos) — Monitoring platforms end + new observability platforms
  "https://github.com/fluent/fluent-bit.git"
  "https://github.com/pganalyze/pganalyze-collector.git"
  "https://github.com/chaos-mesh/chaos-mesh.git"
  "https://github.com/falcosecurity/falcosidekick.git"
  "https://github.com/signoz/signoz.git"
  "https://github.com/uptrace/uptrace.git"
  "https://github.com/coroot/coroot.git"
  "https://github.com/openobserve/openobserve.git"
  "https://github.com/elastic/elastic-agent.git"
  "https://github.com/fluxcd/helm-controller.git"

  # S10 (10 repos) — New observability end + SQL tools + FP tests
  "https://github.com/crossplane/provider-aws.git"
  "https://github.com/awslabs/aws-cloudformation-templates.git"
  "https://github.com/dbcli/pgcli.git"
  "https://github.com/sosedoff/pgweb.git"
  "https://github.com/amacneil/dbmate.git"
  "https://github.com/nektos/act.git"
  "https://github.com/open-policy-agent/conftest.git"
  "https://github.com/anchore/grype.git"
  "https://github.com/aquasecurity/trivy-operator.git"
  "https://github.com/hashicorp/terraform-cdk.git"

  # S11 (10 repos) — Wave 6: Go gRPC/metrics libraries (HIGH TP)
  "https://github.com/grpc-ecosystem/grpc-gateway.git"
  "https://github.com/grpc-ecosystem/go-grpc-middleware.git"
  "https://github.com/grpc-ecosystem/go-grpc-prometheus.git"
  "https://github.com/open-telemetry/opentelemetry-go-contrib.git"
  "https://github.com/hashicorp/go-metrics.git"
  "https://github.com/armon/go-metrics.git"
  "https://github.com/rcrowley/go-metrics.git"
  "https://github.com/prometheus/common.git"
  "https://github.com/cilium/hubble.git"
  "https://github.com/influxdata/influxdb_iox.git"

  # S12 (10 repos) — Rust databases/streaming + Ruby metrics/queue start
  "https://github.com/readysettech/readyset.git"
  "https://github.com/ArroyoSystems/arroyo.git"
  "https://github.com/CnosDB/cnosdb.git"
  "https://github.com/dani-garcia/vaultwarden.git"
  "https://github.com/apache/arrow-rs.git"
  "https://github.com/temporalio/sdk-core.git"
  "https://github.com/cloudflare/boringtun.git"
  "https://github.com/mperham/sidekiq.git"
  "https://github.com/Shopify/statsd-instrument.git"
  "https://github.com/DataDog/dogstatsd-ruby.git"

  # S13 (10 repos) — Ruby + Kotlin gRPC/coroutines
  "https://github.com/prometheus/client_ruby.git"
  "https://github.com/ruby-grape/grape.git"
  "https://github.com/resque/resque.git"
  "https://github.com/elastic/elasticsearch-ruby.git"
  "https://github.com/github/scientist.git"
  "https://github.com/cashapp/sqldelight.git"
  "https://github.com/grpc/grpc-kotlin.git"
  "https://github.com/InsertKoinIO/koin.git"
  "https://github.com/Kotlin/kotlinx.coroutines.git"
  "https://github.com/awslabs/aws-sdk-kotlin.git"

  # S14 (10 repos) — Kotlin end + Scala ZIO/streaming
  "https://github.com/Kotlin/kotlinx.serialization.git"
  "https://github.com/ktorio/ktor.git"
  "https://github.com/zio/zio.git"
  "https://github.com/zio/zio-kafka.git"
  "https://github.com/zio/zio-telemetry.git"
  "https://github.com/spotify/scio.git"
  "https://github.com/twitter/algebird.git"
  "https://github.com/typelevel/doobie.git"
  "https://github.com/PrestaShop/PrestaShop.git"
  "https://github.com/moodle/moodle.git"

  # S15 (10 repos) — PHP end + Elixir + Clojure
  "https://github.com/api-platform/api-platform.git"
  "https://github.com/doctrine/orm.git"
  "https://github.com/nikic/PHP-Parser.git"
  "https://github.com/Seldaek/monolog.git"
  "https://github.com/sneako/finch.git"
  "https://github.com/elixir-tesla/tesla.git"
  "https://github.com/elixir-ecto/postgrex.git"
  "https://github.com/phoenixframework/phoenix_pubsub.git"
  "https://github.com/ring-clojure/ring.git"
  "https://github.com/metosin/reitit.git"

  # S16 (10 repos) — Clojure end + C++ metrics/databases
  "https://github.com/xtdb/xtdb.git"
  "https://github.com/http-kit/http-kit.git"
  "https://github.com/jupp0r/prometheus-cpp.git"
  "https://github.com/vesoft-inc/nebula.git"
  "https://github.com/StarRocks/starrocks.git"
  "https://github.com/sogou/workflow.git"
  "https://github.com/google/benchmark.git"
  "https://github.com/catchorg/Catch2.git"
  "https://github.com/micrometer-metrics/micrometer-tracing.git"
  "https://github.com/micronaut-projects/micronaut-micrometer.git"

  # S17 (10 repos) — Java tracing/Micrometer + Swift
  "https://github.com/OpenAPITools/openapi-generator.git"
  "https://github.com/google/gson.git"
  "https://github.com/assertj/assertj-core.git"
  "https://github.com/Stirling-Tools/Stirling-PDF.git"
  "https://github.com/lucko/spark.git"
  "https://github.com/openzipkin/zipkin.git"
  "https://github.com/swift-server/swift-prometheus.git"
  "https://github.com/swift-server/swift-statsd-client.git"
  "https://github.com/Kitura/Kitura.git"
  "https://github.com/nicklockwood/SwiftFormat.git"

  # S18 (10 repos) — HCL Terraform tools + TypeScript edge/serverless start
  "https://github.com/aquasecurity/tfsec.git"
  "https://github.com/terraform-linters/tflint.git"
  "https://github.com/GoogleCloudPlatform/terraformer.git"
  "https://github.com/cycloidio/terracognita.git"
  "https://github.com/hashicorp/terraform-provider-azuread.git"
  "https://github.com/cloudskiff/driftctl.git"
  "https://github.com/hashicorp/terraform-provider-random.git"
  "https://github.com/trigger-dev/trigger.dev.git"
  "https://github.com/inngest/inngest.git"
  "https://github.com/unkeyed/unkey.git"

  # S19 (10 repos) — TypeScript end + JavaScript analytics/RUM SDKs
  "https://github.com/withastro/astro.git"
  "https://github.com/pmndrs/zustand.git"
  "https://github.com/planetscale/database-js.git"
  "https://github.com/grpc/grpc-web.git"
  "https://github.com/posthog/posthog-js.git"
  "https://github.com/mixpanel/mixpanel-js.git"
  "https://github.com/amplitude/Amplitude-JavaScript.git"
  "https://github.com/DataDog/browser-sdk.git"
  "https://github.com/microsoft/durabletask.git"
  "https://github.com/Azure/azure-signalr.git"

  # S20 (10 repos) — C# end + Dart + Python AI/obs + Lua
  "https://github.com/dotnet/dotnet-monitor.git"
  "https://github.com/microsoft/kiota.git"
  "https://github.com/open-telemetry/opentelemetry-dart.git"
  "https://github.com/dart-lang/http.git"
  "https://github.com/huggingface/accelerate.git"
  "https://github.com/Arize-ai/phoenix.git"
  "https://github.com/open-telemetry/opentelemetry-python-contrib.git"
  "https://github.com/pydantic/pydantic-settings.git"
  "https://github.com/keplerproject/luasocket.git"
  "https://github.com/luvit/luvit.git"
)

# Basenames that collide across orgs — org prefix will be prepended
COLLISION_NAMES="helm-charts charts operator agent http orm ring common connect"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZES=(10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10 10)
SHARD_STARTS=(0 10 20 30 40 50 60 70 80 90 100 110 120 130 140 150 160 170 180 190)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard WAVE 5 Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (10 repos/shard)"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (1hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~1-2hr"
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
exec > /var/log/metricguard-shard-S${SHARD}-w5.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — WAVE 5 Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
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

COLLISION_NAMES="${COLLISION_NAMES}"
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
echo "=== Starting WAVE 5 shard S${SHARD} scan ==="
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

echo "=== WAVE 5 Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-w5-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=5}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    FAILED_SHARDS+=("$SHARD")
  fi

  # Stagger launches by 2s to avoid clone storms
  sleep 2
done

if [ ${#FAILED_SHARDS[@]} -gt 0 ]; then
  echo ""
  echo "WARNING: ${#FAILED_SHARDS[@]} shards failed to launch: ${FAILED_SHARDS[*]}"
fi

echo ""
echo "All ${NUM_SHARDS} Wave 5 instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Wave 5 (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB ARM64)"
echo "  Cost: ~\$0.45/hr each (spot) = ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45" | bc))/hr total"
echo "  Est. total cost: ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45 * 1.5" | bc)) (90min avg run)"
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
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-w5.log"
done

echo ""
echo "Tail live logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  Shard S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-w5.log\""
done

echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
