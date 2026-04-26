#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Wave 4 OSS Scan (186 repos)
# Sources: scripts/more_repos_4.txt (NEW_REPOS_GO_4 through NEW_REPOS_LANG_4B)
# Languages: Go, Java, C#, Python, TypeScript, Rust, Ruby, PHP,
#            Elixir, Kotlin, Scala, HCL
# Uses c7g.12xlarge (48 vCPU, 96GB RAM) — ARM64 Graviton3
# 20 shards × 48 vCPU = 960 vCPU total
# Workers: 45 per shard
# Est. wall time: ~1-2hr (small-medium repos, no heavy C++)
# Shard layout (10/10/10/10/10/10/9×14 = 186 repos):
#   S1  (10): Go cloud SDKs + messaging
#   S2  (10): Go infra libs + schedulers + API SDKs start
#   S3  (10): Go tooling + payment/API SDKs
#   S4  (10): Go comms SDKs + FP linters + APM start
#   S5  (10): Go APM SDKs + infra
#   S6  (10): Go misc + Python ML serving start
#   S7   (9): Python LLM/AI observability
#   S8   (9): Python LLM/vector + async DB + Java CDC start
#   S9   (9): Java CDC/cache + enterprise frameworks
#   S10  (9): Java FP-test + APM SDKs
#   S11  (9): Java APM end + C# enterprise start
#   S12  (9): C# logging + architecture + data persistence
#   S13  (9): C# console/CLI + TS APM start
#   S14  (9): TS large platforms
#   S15  (9): TS ORM + FP-test UI frameworks start
#   S16  (9): TS FP-test UI + analytics/auth
#   S17  (9): TS auth FP-test + Rust async start
#   S18  (9): Rust web/async + mixed streaming/CDC
#   S19  (9): Mixed CDC + Ruby + PHP start
#   S20  (9): PHP + Elixir + Kotlin/Scala + HCL
# Usage: bash scripts/ec2/open_ec2_wave4_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=20  # 20 shards × 48 vCPU = 960 vCPU
WORKERS=45                     # 48 cores, 45 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-${MG_SCAN_ROUND:-round68}}"
SCAN_TIMEOUT=3600              # 1 hour per repo (small-medium repos)
DISK_SIZE=300                  # 300GB

# ──────────────────────────────────────────────────────────────────
# 186 repos across 11 shards
# Sources: more_repos_4.txt (NEW_REPOS_GO_4 through NEW_REPOS_LANG_4B)
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # S1 (10 repos) — Go: cloud SDKs + messaging
  "https://github.com/aws/aws-sdk-go.git"
  "https://github.com/aws/aws-sdk-go-v2.git"
  "https://github.com/go-kratos/kratos.git"
  "https://github.com/gorilla/websocket.git"
  "https://github.com/inetaf/tcpproxy.git"
  "https://github.com/luraproject/lura.git"
  "https://github.com/envoyproxy/go-control-plane.git"
  "https://github.com/bufbuild/connect-go.git"
  "https://github.com/Shopify/sarama.git"
  "https://github.com/confluentinc/confluent-kafka-go.git"

  # S2 (10 repos) — Go: infra libs + schedulers + API SDKs start
  "https://github.com/go-redis/redis.git"
  "https://github.com/apache/dubbo-go.git"
  "https://github.com/apache/rocketmq-client-go.git"
  "https://github.com/hibiken/asynq.git"
  "https://github.com/google/go-cloud.git"
  "https://github.com/hashicorp/go-plugin.git"
  "https://github.com/oapi-codegen/oapi-codegen.git"
  "https://github.com/steebchen/prisma-client-go.git"
  "https://github.com/uber-go/ratelimit.git"
  "https://github.com/reugn/go-quartz.git"

  # S3 (10 repos) — Go: tooling + payment/API SDKs
  "https://github.com/panjf2000/ants.git"
  "https://github.com/robfig/cron.git"
  "https://github.com/knadh/koanf.git"
  "https://github.com/PagerDuty/go-pagerduty.git"
  "https://github.com/FerretDB/FerretDB.git"
  "https://github.com/spf13/afero.git"
  "https://github.com/uber-go/goleak.git"
  "https://github.com/google/cel-go.git"
  "https://github.com/emicklei/go-restful.git"
  "https://github.com/stripe/stripe-go.git"

  # S4 (10 repos) — Go: comms SDKs + FP linters + APM start
  "https://github.com/twilio/twilio-go.git"
  "https://github.com/slack-go/slack.git"
  "https://github.com/bwmarrin/discordgo.git"
  "https://github.com/securego/gosec.git"
  "https://github.com/dominikh/go-tools.git"
  "https://github.com/google/wire.git"
  "https://github.com/go-task/task.git"
  "https://github.com/getsentry/sentry-go.git"
  "https://github.com/newrelic/go-agent.git"
  "https://github.com/honeycombio/beeline-go.git"

  # S5 (10 repos) — Go: APM SDKs + infra
  "https://github.com/elastic/apm-agent-go.git"
  "https://github.com/elastic/go-elasticsearch.git"
  "https://github.com/signalfx/signalfx-go-tracing.git"
  "https://github.com/DataDog/datadog-go.git"
  "https://github.com/circonus-labs/circonus-unified-agent.git"
  "https://github.com/jaegertracing/jaeger-client-go.git"
  "https://github.com/rollbar/rollbar-go.git"
  "https://github.com/cloudflare/cloudflared.git"
  "https://github.com/riverqueue/river.git"
  "https://github.com/thanos-io/objstore.git"

  # S6 (10 repos) — Go: misc + Python ML serving start
  "https://github.com/charmbracelet/log.git"
  "https://github.com/alexliesenfeld/health.git"
  "https://github.com/kube-logging/logging-operator.git"
  "https://github.com/palantir/conjure-go.git"
  "https://github.com/go-playground/validator.git"
  "https://github.com/jina-ai/jina.git"
  "https://github.com/milvus-io/pymilvus.git"
  "https://github.com/langchain-ai/langchain-experimental.git"
  "https://github.com/pytorch/serve.git"
  "https://github.com/bentoml/BentoML.git"

  # S7 (9 repos) — Python: LLM/AI observability
  "https://github.com/honeycombio/beeline-python.git"
  "https://github.com/confident-ai/deepeval.git"
  "https://github.com/giskard-ai/giskard.git"
  "https://github.com/whylabs/whylogs.git"
  "https://github.com/elastic/elasticsearch-py.git"
  "https://github.com/traceloop/openllmetry.git"
  "https://github.com/stanfordnlp/dspy.git"
  "https://github.com/marqo-ai/marqo.git"
  "https://github.com/vespa-engine/pyvespa.git"

  # S8 (9 repos) — Python: LLM/vector + async DB + Java CDC start
  "https://github.com/unstructured-io/unstructured.git"
  "https://github.com/mongodb/motor.git"
  "https://github.com/roman-right/beanie.git"
  "https://github.com/cloud-custodian/cloud-custodian.git"
  "https://github.com/agentops-ai/agentops.git"
  "https://github.com/phospho-app/phospho.git"
  "https://github.com/mem0ai/mem0.git"
  "https://github.com/cossacklabs/acra.git"
  "https://github.com/alibaba/canal.git"

  # S9 (9 repos) — Java: CDC/cache + enterprise frameworks
  "https://github.com/apache/curator.git"
  "https://github.com/ben-manes/caffeine.git"
  "https://github.com/eclipse-vertx/vert.x.git"
  "https://github.com/aerospike/aerospike-client-java.git"
  "https://github.com/grafana/jfr-parser.git"
  "https://github.com/graphql-java/graphql-java.git"
  "https://github.com/graphql-java/graphql-java-spring.git"
  "https://github.com/alibaba/fastjson.git"
  "https://github.com/google/guice.git"

  # S10 (9 repos) — Java: FP-test + APM SDKs
  "https://github.com/apache/commons-pool.git"
  "https://github.com/javaparser/javaparser.git"
  "https://github.com/google/truth.git"
  "https://github.com/apache/shiro.git"
  "https://github.com/undertow-io/undertow.git"
  "https://github.com/openzipkin/brave.git"
  "https://github.com/signalfx/signalfx-java.git"
  "https://github.com/eclipse/microprofile-metrics.git"
  "https://github.com/jeremylong/DependencyCheck.git"

  # S11 (9 repos) — Java APM end + C# enterprise start
  "https://github.com/dotnet-architecture/eShopOnContainers.git"
  "https://github.com/Cysharp/MagicOnion.git"
  "https://github.com/NServiceBus/NServiceBus.git"
  "https://github.com/microsoft/ApplicationInsights-dotnet.git"
  "https://github.com/SteeltoeOSS/Steeltoe.git"
  "https://github.com/SQLStreamStore/SqlStreamStore.git"
  "https://github.com/elastic/elasticsearch-net.git"
  "https://github.com/neo4j/neo4j-dotnet-driver.git"
  "https://github.com/StackExchange/Dapper.git"

  # S12 (9 repos) — C#: logging + architecture + data persistence
  "https://github.com/serilog/serilog-sinks-console.git"
  "https://github.com/serilog/serilog-settings-configuration.git"
  "https://github.com/ardalis/CleanArchitecture.git"
  "https://github.com/Coravel/Coravel.git"
  "https://github.com/dotnet-architecture/eShopOnWeb.git"
  "https://github.com/CarterCommunity/Carter.git"
  "https://github.com/Polly-Contrib/WaitAndRetry.git"
  "https://github.com/JasperFx/marten.git"
  "https://github.com/dotnet/SqlClient.git"

  # S13 (9 repos) — C#: console/CLI + TS APM start
  "https://github.com/spectreconsole/spectre.console.git"
  "https://github.com/mayuki/Cocona.git"
  "https://github.com/mcollina/pino.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/grafana/grafana-foundation-sdk.git"
  "https://github.com/socketio/engine.io.git"
  "https://github.com/fastify/under-pressure.git"
  "https://github.com/metriport/metriport.git"

  # S14 (9 repos) — TS: large platforms
  "https://github.com/windmill-labs/windmill.git"
  "https://github.com/activepieces/activepieces.git"
  "https://github.com/Infisical/infisical.git"
  "https://github.com/hatchet-dev/hatchet.git"
  "https://github.com/dittofeed/dittofeed.git"
  "https://github.com/laudspeaker/laudspeaker.git"
  "https://github.com/sst/sst.git"
  "https://github.com/elysiajs/elysia.git"
  "https://github.com/nhost/nhost.git"

  # S15 (9 repos) — TS: ORM + FP-test UI frameworks start
  "https://github.com/mikro-orm/mikro-orm.git"
  "https://github.com/nestjs/throttler.git"
  "https://github.com/clerk/javascript.git"
  "https://github.com/meilisearch/meilisearch-js.git"
  "https://github.com/Effect-TS/effect.git"
  "https://github.com/colinhacks/zod.git"
  "https://github.com/reduxjs/redux.git"
  "https://github.com/mrdoob/three.js.git"
  "https://github.com/TanStack/router.git"

  # S16 (9 repos) — TS: FP-test UI + analytics/auth
  "https://github.com/shadcn-ui/ui.git"
  "https://github.com/visionmedia/debug.git"
  "https://github.com/facebook/draft-js.git"
  "https://github.com/ueberdosis/tiptap.git"
  "https://github.com/fp-ts/fp-ts.git"
  "https://github.com/s-r-x/bull-monitor.git"
  "https://github.com/aptabase/aptabase.git"
  "https://github.com/logto-io/logto.git"
  "https://github.com/baptisteArno/typebot.io.git"

  # S17 (9 repos) — TS: auth FP-test + Rust async start
  "https://github.com/cerbos/cerbos-sdk-node.git"
  "https://github.com/tremorlabs/tremor.git"
  "https://github.com/emilkowalski/sonner.git"
  "https://github.com/tinyhttp/tinyhttp.git"
  "https://github.com/tokio-rs/tokio-metrics.git"
  "https://github.com/async-graphql/async-graphql.git"
  "https://github.com/metrics-rs/metrics.git"
  "https://github.com/shuttle-hq/shuttle.git"
  "https://github.com/loco-rs/loco.git"

  # S18 (9 repos) — Rust: web/async + mixed streaming/CDC
  "https://github.com/poem-web/poem.git"
  "https://github.com/seanmonstar/warp.git"
  "https://github.com/nickel-lang/nickel.git"
  "https://github.com/tikv/pprof-rs.git"
  "https://github.com/Byron/gitoxide.git"
  "https://github.com/mozilla/sccache.git"
  "https://github.com/redpanda-data/connect.git"
  "https://github.com/apache/pekko-http.git"
  "https://github.com/emitter-io/emitter.git"

  # S19 (9 repos) — Mixed CDC + Ruby + PHP start
  "https://github.com/open-feature/open-feature-operator.git"
  "https://github.com/dry-rb/dry-monitor.git"
  "https://github.com/trailblazer/trailblazer.git"
  "https://github.com/ankane/ahoy.git"
  "https://github.com/ankane/blazer.git"
  "https://github.com/faye/faye.git"
  "https://github.com/php-enqueue/enqueue-dev.git"
  "https://github.com/symfony/messenger.git"
  "https://github.com/spatie/laravel-health.git"

  # S20 (9 repos) — PHP + Elixir + Kotlin/Scala + HCL
  "https://github.com/spiral/roadrunner-laravel.git"
  "https://github.com/surface-ui/surface.git"
  "https://github.com/cloudposse/terraform-aws-eks-cluster.git"
  "https://github.com/mockk/mockk.git"
  "https://github.com/scalameta/scalameta.git"
  "https://github.com/elixir-lang/gen_stage.git"
  "https://github.com/terraform-aws-modules/terraform-aws-rds.git"
  "https://github.com/terraform-aws-modules/terraform-aws-alb.git"
  "https://github.com/laravel/pennant.git"
)

# Basenames that could collide with generic names (safety net)
COLLISION_NAMES="health log connect serve surface messenger sdk framework"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZES=(10 10 10 10 10 10 9 9 9 9 9 9 9 9 9 9 9 9 9 9)
SHARD_STARTS=(0 10 20 30 40 50 60 69 78 87 96 105 114 123 132 141 150 159 168 177)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard WAVE 4 Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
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
exec > /var/log/metricguard-shard-S${SHARD}-w4.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — WAVE 4 Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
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

COLLISION_NAMES="health log connect serve surface messenger sdk framework"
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
echo "=== Starting WAVE 4 shard S${SHARD} scan ==="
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

echo "=== WAVE 4 Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-w4-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=4}]" \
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
echo "All ${NUM_SHARDS} Wave 4 instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Wave 4 (${NUM_SHARDS} shards)"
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
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-w4.log"
done

echo ""
echo "Tail live logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  Shard S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-w4.log\""
done

echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
