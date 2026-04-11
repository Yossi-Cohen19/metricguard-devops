#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Launch 18x EC2 (ARM64 Graviton) for Sharded OSS Scan (auto-terminate)
# Usage: bash scripts/open_ec2_oss_scan_sharded.sh
# ──────────────────────────────────────────────────────────────────
set -euo pipefail

INSTANCE_TYPE="c7g.4xlarge"    # 16 vCPU, 32GB RAM, ARM64 Graviton3 (10×16=160 vCPUs, within 300 quota)
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=18
WORKERS=15                     # 16 cores, 15 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="round14"

# ──────────────────────────────────────────────────────────────────
# Full repo list (257 repos)
# ──────────────────────────────────────────────────────────────────
REPOS=(
  "https://github.com/microsoft/vscode.git"
  "https://github.com/microsoft/TypeScript.git"
  "https://github.com/microsoft/terminal.git"
  "https://github.com/microsoft/PowerToys.git"
  "https://github.com/microsoft/playwright.git"
  "https://github.com/facebook/react.git"
  "https://github.com/facebook/react-native.git"
  "https://github.com/google/guava.git"
  "https://github.com/google/jax.git"
  "https://github.com/apple/swift.git"
  "https://github.com/jqlang/jq.git"
  "https://github.com/hashicorp/terraform.git"
  "https://github.com/hashicorp/vault.git"
  "https://github.com/hashicorp/packer.git"
  "https://github.com/hashicorp/nomad.git"
  "https://github.com/argoproj/argo-cd.git"
  "https://github.com/clojure/clojure.git"
  "https://github.com/prometheus/prometheus.git"
  "https://github.com/google/leveldb.git"
  "https://github.com/istio/istio.git"
  "https://github.com/traefik/traefik.git"
  "https://github.com/lodash/lodash.git"
  "https://github.com/containerd/containerd.git"
  "https://github.com/docker/compose.git"
  "https://github.com/helm/helm.git"
  "https://github.com/pulumi/pulumi.git"
  "https://github.com/crossplane/crossplane.git"
  "https://github.com/linkerd/linkerd2.git"
  "https://github.com/cloudflare/pingora.git"
  "https://github.com/tokio-rs/tokio.git"
  "https://github.com/rust-lang/cargo.git"
  "https://github.com/nim-lang/Nim.git"
  "https://github.com/aws/aws-cli.git"
  "https://github.com/rancher/rancher.git"
  "https://github.com/etcd-io/etcd.git"
  "https://github.com/coredns/coredns.git"
  "https://github.com/fluent/fluentd.git"
  "https://github.com/apache/kafka.git"
  "https://github.com/d3/d3.git"
  "https://github.com/expressjs/express.git"
  "https://github.com/vlang/v.git"
  "https://github.com/apache/cassandra.git"
  "https://github.com/apache/airflow.git"
  "https://github.com/apache/superset.git"
  "https://github.com/odin-lang/Odin.git"
  "https://github.com/trinodb/trino.git"
  "https://github.com/dbt-labs/dbt-core.git"
  "https://github.com/qdrant/qdrant.git"
  "https://github.com/milvus-io/milvus.git"
  "https://github.com/huggingface/transformers.git"
  "https://github.com/langchain-ai/langchain.git"
  "https://github.com/vllm-project/vllm.git"
  "https://github.com/ray-project/ray.git"
  "https://github.com/redis/redis.git"
  "https://github.com/postgres/postgres.git"
  "https://github.com/ClickHouse/ClickHouse.git"
  "https://github.com/vercel/next.js.git"
  "https://github.com/nestjs/nest.git"
  "https://github.com/sveltejs/svelte.git"
  "https://github.com/vuejs/core.git"
  "https://github.com/angular/angular.git"
  "https://github.com/tailwindlabs/tailwindcss.git"
  "https://github.com/eslint/eslint.git"
  "https://github.com/prettier/prettier.git"
  "https://github.com/dbt-labs/dbt-utils.git"
  "https://github.com/dotnet/runtime.git"
  "https://github.com/pallets/flask.git"
  "https://github.com/tiangolo/fastapi.git"
  "https://github.com/django/django.git"
  "https://github.com/spring-projects/spring-boot.git"
  "https://github.com/spring-projects/spring-framework.git"
  "https://github.com/laravel/laravel.git"
  "https://github.com/Automattic/wordpress.git"
  "https://github.com/jenkinsci/jenkins.git"
  "https://github.com/keycloak/keycloak.git"
  "https://github.com/bitwarden/server.git"
  "https://github.com/ory/kratos.git"
  "https://github.com/authelia/authelia.git"
  "https://github.com/nvm-sh/nvm.git"
  "https://github.com/hashicorp/boundary.git"
  "https://github.com/dexidp/dex.git"
  "https://github.com/pomerium/pomerium.git"
  "https://github.com/rustls/rustls.git"
  "https://github.com/openssl/openssl.git"
  "https://github.com/curl/curl.git"
  "https://github.com/nodejs/node.git"
  "https://github.com/denoland/deno.git"
  "https://github.com/oven-sh/bun.git"
  "https://github.com/rust-lang/rust.git"
  "https://github.com/golang/go.git"
  "https://github.com/python/cpython.git"
  "https://github.com/ruby/ruby.git"
  "https://github.com/php/php-src.git"
  "https://github.com/llvm/llvm-project.git"
  "https://github.com/DataDog/datadog-agent.git"
  "https://github.com/cockroachdb/cockroach.git"
  "https://github.com/open-telemetry/opentelemetry-go.git"
  "https://github.com/open-telemetry/opentelemetry-java.git"
  "https://github.com/open-telemetry/opentelemetry-js.git"
  "https://github.com/open-telemetry/opentelemetry-python.git"
  "https://github.com/terraform-aws-modules/terraform-aws-eks.git"
  "https://github.com/terraform-aws-modules/terraform-aws-vpc.git"
  "https://github.com/antonbabenko/pre-commit-terraform.git"
  "https://github.com/gruntwork-io/terragrunt.git"
  "https://github.com/JetBrains/kotlin.git"
  "https://github.com/square/okhttp.git"
  "https://github.com/android/architecture-samples.git"
  "https://github.com/detekt/detekt.git"
  "https://github.com/jellyfin/jellyfin.git"
  "https://github.com/dotnet/roslyn.git"
  "https://github.com/AvaloniaUI/Avalonia.git"
  "https://github.com/AutoMapper/AutoMapper.git"
  "https://github.com/tauri-apps/tauri.git"
  "https://github.com/meilisearch/meilisearch.git"
  "https://github.com/swc-project/swc.git"
  "https://github.com/alacritty/alacritty.git"
  "https://github.com/apache/flink.git"
  "https://github.com/moby/moby.git"
  "https://github.com/webpack/webpack.git"
  "https://github.com/apache/spark.git"
  "https://github.com/Kong/kong.git"
  "https://github.com/neovim/neovim.git"
  "https://github.com/flutter/flutter.git"
  "https://github.com/rrousselGit/riverpod.git"
  "https://github.com/Alamofire/Alamofire.git"
  "https://github.com/ReactiveX/RxSwift.git"
  "https://github.com/akka/akka.git"
  "https://github.com/playframework/playframework.git"
  "https://github.com/gitlabhq/gitlabhq.git"
  "https://github.com/rails/rails.git"
  "https://github.com/discourse/discourse.git"
  "https://github.com/mastodon/mastodon.git"
  "https://github.com/Homebrew/brew.git"
  "https://github.com/envoyproxy/envoy.git"
  "https://github.com/godotengine/godot.git"
  "https://github.com/bitcoin/bitcoin.git"
  "https://github.com/electron/electron.git"
  "https://github.com/ohmyzsh/ohmyzsh.git"
  "https://github.com/pi-hole/pi-hole.git"
  "https://github.com/getsentry/sentry.git"
  "https://github.com/phoenixframework/phoenix.git"
  "https://github.com/elixir-lang/elixir.git"
  "https://github.com/plausible/analytics.git"
  "https://github.com/gradle/gradle.git"
  "https://github.com/apache/groovy.git"
  "https://github.com/nextcloud/server.git"
  "https://github.com/symfony/symfony.git"
  "https://github.com/matomo-org/matomo.git"
  "https://github.com/supabase/supabase.git"
  "https://github.com/timescale/timescaledb.git"
  "https://github.com/argoproj/argo-rollouts.git"
  "https://github.com/external-secrets/external-secrets.git"
  "https://github.com/hashicorp/consul.git"
  "https://github.com/falcosecurity/falco.git"
  "https://github.com/firecracker-microvm/firecracker.git"
  "https://github.com/bottlerocket-os/bottlerocket.git"
  "https://github.com/terraform-google-modules/terraform-google-kubernetes-engine.git"
  "https://github.com/bridgecrewio/checkov.git"
  "https://github.com/cyclops-ui/cyclops.git"
  "https://github.com/rapid7/metasploit-framework.git"
  "https://github.com/sqlmapproject/sqlmap.git"
  "https://github.com/nmap/nmap.git"
  "https://github.com/apache/guacamole-server.git"
  "https://github.com/apache/pulsar.git"
  "https://github.com/questdb/questdb.git"
  "https://github.com/dotnet/efcore.git"
  "https://github.com/nunit/nunit.git"
  "https://github.com/elixir-plug/plug.git"
  "https://github.com/absinthe-graphql/absinthe.git"
  "https://github.com/apache/samza.git"
  "https://github.com/com-lihaoyi/mill.git"
  "https://github.com/microsoft/garnet.git"
  "https://github.com/remix-run/remix.git"
  "https://github.com/trpc/trpc.git"
  "https://github.com/strapi/strapi.git"
  "https://github.com/gohugoio/hugo.git"
  "https://github.com/phpstan/phpstan.git"
  "https://github.com/bcit-ci/CodeIgniter.git"
  "https://github.com/preactjs/preact.git"
  "https://github.com/pytorch/pytorch.git"
  "https://github.com/tensorflow/tensorflow.git"
  "https://github.com/deepset-ai/haystack.git"
  "https://github.com/dask/dask.git"
  "https://github.com/torvalds/linux.git"
  "https://github.com/freebsd/freebsd-src.git"
  "https://github.com/haiku/haiku.git"
  "https://github.com/SerenityOS/serenity.git"
  "https://github.com/facebook/rocksdb.git"
  "https://github.com/cilium/cilium.git"
  "https://github.com/valkey-io/valkey.git"
  "https://github.com/appwrite/appwrite.git"
  "https://github.com/directus/directus.git"
  "https://github.com/TryGhost/Ghost.git"
  "https://github.com/kubernetes/kubernetes.git"
  "https://github.com/grafana/grafana.git"
  "https://github.com/crystal-lang/crystal.git"
  "https://github.com/ziglang/zig.git"
  "https://github.com/elastic/elasticsearch.git"
  "https://github.com/apache/hadoop.git"
  "https://github.com/ansible/ansible.git"
  "https://github.com/apache/maven.git"
  "https://github.com/spring-projects/spring-security.git"
  "https://github.com/pinterest/ktlint.git"
  "https://github.com/square/retrofit.git"
  "https://github.com/sbt/sbt.git"
  "https://github.com/twitter/finagle.git"
  "https://github.com/spockframework/spock.git"
  "https://github.com/jenkinsci/job-dsl-plugin.git"
  "https://github.com/dart-lang/sdk.git"
  "https://github.com/felangel/bloc.git"
  "https://github.com/Moya/Moya.git"
  "https://github.com/apple/swift-nio.git"
  "https://github.com/ant-design/ant-design.git"
  "https://github.com/mui/material-ui.git"
  "https://github.com/socketio/socket.io.git"
  "https://github.com/chartjs/Chart.js.git"
  "https://github.com/hashicorp/terraform-provider-aws.git"
  "https://github.com/kubernetes-sigs/kustomize.git"
  "https://github.com/minio/minio.git"
  "https://github.com/syncthing/syncthing.git"
  "https://github.com/biomejs/biome.git"
  "https://github.com/astral-sh/ruff.git"
  "https://github.com/lapce/lapce.git"
  "https://github.com/bats-core/bats-core.git"
  "https://github.com/OAI/OpenAPI-Specification.git"
  "https://github.com/celery/celery.git"
  "https://github.com/psf/requests.git"
  "https://github.com/scrapy/scrapy.git"
  "https://github.com/opencv/opencv.git"
  "https://github.com/mongodb/mongo.git"
  "https://github.com/protocolbuffers/protobuf.git"
  "https://github.com/mattermost/mattermost.git"
  "https://github.com/dotnet/aspnetcore.git"
  "https://github.com/heartcombo/devise.git"
  "https://github.com/jekyll/jekyll.git"
  "https://github.com/fastlane/fastlane.git"
  "https://github.com/guzzle/guzzle.git"
  "https://github.com/sebastianbergmann/phpunit.git"
  "https://github.com/minetest/minetest.git"
  "https://github.com/defold/defold.git"
  "https://github.com/elixir-ecto/ecto.git"
  "https://github.com/nerves-project/nerves.git"
  "https://github.com/dotnet/maui.git"
  "https://github.com/StackExchange/StackExchange.Redis.git"
  "https://github.com/elastic/logstash.git"
  "https://github.com/grafana/k6.git"
  "https://github.com/coil-kt/coil.git"
  "https://github.com/ChartsOrg/Charts.git"
  "https://github.com/docker-library/official-images.git"
  "https://github.com/provectus/kafka-ui.git"
)

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZE=$(( (TOTAL_REPOS + NUM_SHARDS - 1) / NUM_SHARDS ))

echo "================================================================"
echo "  MetricGuard Sharded OSS Scan Launcher"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
echo "  Instance type: ${INSTANCE_TYPE} (16 vCPU, 32GB RAM, ARM64)"
echo "  Workers per instance: ${WORKERS}"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "================================================================"
echo ""

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites (shared across all shards)
# ──────────────────────────────────────────────────────────────────

# Get latest Amazon Linux 2023 ARM64 AMI
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI (ARM64): $AMI_ID"

# Get VPC from subnet
VPC_ID=$(aws ec2 describe-subnets \
  --region "$REGION" \
  --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' \
  --output text)
echo "VPC: $VPC_ID"

# Get or create security group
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

# Get or create IAM instance profile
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

for SHARD in $(seq 1 $NUM_SHARDS); do
  START_IDX=$(( (SHARD - 1) * SHARD_SIZE ))
  END_IDX=$(( START_IDX + SHARD_SIZE ))
  if [ $END_IDX -gt $TOTAL_REPOS ]; then
    END_IDX=$TOTAL_REPOS
  fi
  SHARD_COUNT=$(( END_IDX - START_IDX ))

  # Build the repo list for this shard
  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Shard ${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  # ── Generate user-data for this shard ────────────────────────────
  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard${SHARD}.log 2>&1
set -x

echo "=== MetricGuard Round 14 — Shard ${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"
echo "Arch: \$(uname -m)"

# Install deps (AL2023 ARM64)
dnf install -y python3.11 python3.11-pip git golang jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || \
yum install -y python3.11 python3.11-pip git golang jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu 2>/dev/null || true

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install --no-cache-dir --upgrade pip
pip install --no-cache-dir -e ".[pro]" || pip install --no-cache-dir -e ".[semgrep,rich]" || pip install --no-cache-dir -e .

# Build Go SSA binary for Linux ARM64
export HOME=/root GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/.cache/go-build
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript 2>&1 || echo "WARN: npm install failed"
npx tsc --project tsconfig.json 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine (fat JAR — arch-independent)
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

echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard ${SHARD} ==="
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

# Fix ownership
chown -R ec2-user:ec2-user /opt/MetricGuard

# ── Run scan ───────────────────────────────────────────────────────
echo "=== Starting shard ${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && bash scripts/oss_scan_simple.sh ${WORKERS}"

# ── Upload results to S3 ──────────────────────────────────────────
echo "=== Uploading results to S3 ==="
aws s3 sync /opt/MetricGuard/Reports/oss_round14/ ${S3_BUCKET}/${ROUND}/shard-${SHARD}/ --region ${REGION}

# Signal completion
echo "SHARD_${SHARD}_COMPLETE" > /tmp/shard_done
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-${SHARD}/_DONE --region ${REGION}

echo "=== Shard ${SHARD} COMPLETE — shutting down ==="
# R14: Auto-shutdown after scan completes (saves cost, no manual termination needed)
shutdown -h now
USERDATA_EOF
)

  # ── Launch instance ──────────────────────────────────────────────
  INSTANCE_ID=$(aws ec2 run-instances \
    --region "$REGION" \
    --image-id "$AMI_ID" \
    --instance-type "$INSTANCE_TYPE" \
    --key-name "$KEY_NAME" \
    --security-group-ids "$SG_ID" \
    --subnet-id "$SUBNET_ID" \
    --associate-public-ip-address \
    ${PROFILE_ARN:+--iam-instance-profile "Arn=$PROFILE_ARN"} \
    --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":200,"VolumeType":"gp3","Iops":6000,"Throughput":400}}]' \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-shard-${SHARD}}]" \
    --query 'Instances[0].InstanceId' \
    --output text)

  INSTANCE_IDS+=("$INSTANCE_ID")
  echo "  Launched: $INSTANCE_ID"
done

echo ""
echo "All ${NUM_SHARDS} instances launched. Waiting for public IPs..."
sleep 15

# ──────────────────────────────────────────────────────────────────
# Print summary
# ──────────────────────────────────────────────────────────────────
echo ""
echo "================================================================"
echo "  MetricGuard Round 14 — ${NUM_SHARDS}-Shard ARM64 Scan"
echo "  Instance type: ${INSTANCE_TYPE} (16 vCPU, 32GB RAM, ARM64 Graviton3)"
echo "  Cost: ~\$0.48/hr each = ~\$8.64/hr total (auto-terminate on completion)"
echo "================================================================"

for i in $(seq 0 $((NUM_SHARDS - 1))); do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  START_IDX=$(( i * SHARD_SIZE ))
  END_IDX=$(( START_IDX + SHARD_SIZE ))
  if [ $END_IDX -gt $TOTAL_REPOS ]; then
    END_IDX=$TOTAL_REPOS
  fi

  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")

  echo ""
  echo "  Shard ${SHARD}: ${IID}"
  echo "    Repos: ${START_IDX}-$((END_IDX - 1)) ($((END_IDX - START_IDX)) repos)"
  echo "    IP: ${PUBLIC_IP}"
  echo "    SSH: ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "    Log: sudo tail -f /var/log/metricguard-shard${SHARD}.log"
done

echo ""
echo "================================================================"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "================================================================"
echo ""
echo "Monitor all shards:"
for i in $(seq 0 $((NUM_SHARDS - 1))); do
  SHARD=$((i + 1))
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances \
    --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  echo "  Shard ${SHARD}: ssh -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP} 'sudo tail -f /var/log/metricguard-shard${SHARD}.log'"
done

echo ""
echo "Check completion:"
echo "  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo ""
echo "Merge results locally:"
echo "  mkdir -p Reports/oss_round14"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/oss_round14/ --exclude '*log_*'"
echo ""
echo "NOTE: Instances auto-terminate after scan completes (shutdown -h → terminate)."
echo "Manual terminate if needed:"
echo "  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
