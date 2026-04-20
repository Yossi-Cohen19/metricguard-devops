#!/usr/bin/env bash
# Clone Wave 2 repos that have active findings in R53 Wave 2 (160 repos).
# Zero-TP repos from R53 are excluded.
# Usage: bash scripts/ec2/clone_all_2.sh

set -euo pipefail

REPOS=(
  # === Go (Cloud Native, Orchestration, APM, Proxies) ===
  "https://github.com/jaegertracing/jaeger.git"
  "https://github.com/open-telemetry/opentelemetry-collector.git"
  "https://github.com/caddyserver/caddy.git"
  "https://github.com/influxdata/influxdb.git"
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/pingcap/tidb.git"
  "https://github.com/zeromicro/go-zero.git"
  "https://github.com/projectcalico/calico.git"
  "https://github.com/k3s-io/k3s.git"
  "https://github.com/argoproj/argo-workflows.git"
  "https://github.com/argoproj/argo-events.git"
  "https://github.com/goharbor/harbor.git"

  # === Python (Data, ML, Web, Orchestration) ===
  "https://github.com/home-assistant/core.git"
  "https://github.com/localstack/localstack.git"
  "https://github.com/posthog/posthog.git"
  "https://github.com/Odoo/odoo.git"
  "https://github.com/frappe/frappe.git"
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/dagster-io/dagster.git"
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/saltstack/salt.git"
  "https://github.com/gradio-app/gradio.git"
  "https://github.com/python/mypy.git"
  "https://github.com/searxng/searxng.git"
  "https://github.com/pydantic/pydantic.git"

  # === Java (Big Data, Enterprise, APM, IoT) ===
  "https://github.com/apache/skywalking.git"
  "https://github.com/apache/dubbo.git"
  "https://github.com/apache/rocketmq.git"
  "https://github.com/apache/druid.git"
  "https://github.com/alibaba/nacos.git"
  "https://github.com/thingsboard/thingsboard.git"
  "https://github.com/prestodb/presto.git"
  "https://github.com/SonarSource/sonarqube.git"
  "https://github.com/hazelcast/hazelcast.git"
  "https://github.com/dropwizard/dropwizard.git"

  # === C# / .NET (Enterprise Web, Messaging, Proxies) ===
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/MassTransit/MassTransit.git"
  "https://github.com/Quartznet/quartznet.git"
  "https://github.com/AppMetrics/AppMetrics.git"
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/NuGet/NuGetGallery.git"
  "https://github.com/App-vNext/Polly.git"

  # === TypeScript / JavaScript (Fullstack, Backend, Frameworks) ===
  "https://github.com/RocketChat/Rocket.Chat.git"
  "https://github.com/freeCodeCamp/freeCodeCamp.git"
  "https://github.com/medusajs/medusa.git"
  "https://github.com/hoppscotch/hoppscotch.git"
  "https://github.com/backstage/backstage.git"
  "https://github.com/elastic/kibana.git"
  "https://github.com/n8n-io/n8n.git"
  "https://github.com/Budibase/budibase.git"
  "https://github.com/appsmithorg/appsmith.git"
  "https://github.com/ToolJet/ToolJet.git"
  "https://github.com/payloadcms/payload.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/redwoodjs/redwood.git"
  "https://github.com/vercel/turborepo.git"
  "https://github.com/typeorm/typeorm.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"
  "https://github.com/angular/angular-cli.git"

  # === Java (Enterprise, Big Data, Cloud-Native) ===
  "https://github.com/apache/nifi.git"
  "https://github.com/apache/camel.git"
  "https://github.com/apache/pinot.git"
  "https://github.com/Netflix/conductor.git"
  "https://github.com/line/armeria.git"
  "https://github.com/quarkusio/quarkus.git"
  "https://github.com/grpc/grpc-java.git"
  "https://github.com/elastic/apm-agent-java.git"
  "https://github.com/reactor/reactor-core.git"
  "https://github.com/resilience4j/resilience4j.git"
  "https://github.com/OpenFeign/feign.git"
  "https://github.com/wildfly/wildfly.git"
  "https://github.com/hibernate/hibernate-orm.git"
  "https://github.com/apache/beam.git"
  "https://github.com/apache/iceberg.git"
  "https://github.com/apache/hive.git"
  "https://github.com/apache/solr.git"
  "https://github.com/apache/shardingsphere.git"
  "https://github.com/apache/ozone.git"
  "https://github.com/micrometer-metrics/micrometer.git"
  "https://github.com/alibaba/spring-cloud-alibaba.git"
  "https://github.com/debezium/debezium.git"
  "https://github.com/openrewrite/rewrite.git"

  # === Go (Networking, Cloud, Databases) ===
  "https://github.com/prometheus/client_golang.git"
  "https://github.com/grpc/grpc-go.git"
  "https://github.com/google/cadvisor.git"
  "https://github.com/kubernetes/minikube.git"
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"
  "https://github.com/docker/cli.git"
  "https://github.com/envoyproxy/ratelimit.git"
  "https://github.com/minio/mc.git"
  "https://github.com/influxdata/kapacitor.git"
  "https://github.com/go-kit/kit.git"

  # === Python (SDKs, Data Engineering, Web) ===
  "https://github.com/getsentry/sentry-python.git"
  "https://github.com/ansible/awx.git"
  "https://github.com/wagtail/wagtail.git"
  "https://github.com/huggingface/datasets.git"
  "https://github.com/sqlalchemy/sqlalchemy.git"
  "https://github.com/certbot/certbot.git"
  "https://github.com/pypa/pipenv.git"

  # === C# / .NET (SDKs, Frameworks, OTel) ===
  "https://github.com/dotnet/aspire.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/bitwarden/clients.git"

  # === TypeScript / JavaScript (Meta-Frameworks, Build Tools) ===
  "https://github.com/vercel/turborepo.git"

  # === Go (Cloud Native, Observability Backends, K8s Operators) ===
  "https://github.com/thanos-io/thanos.git"
  "https://github.com/cortexproject/cortex.git"
  "https://github.com/grafana/loki.git"
  "https://github.com/grafana/mimir.git"
  "https://github.com/grafana/tempo.git"
  "https://github.com/grafana/alloy.git"
  "https://github.com/tektoncd/pipeline.git"
  "https://github.com/open-policy-agent/opa.git"
  "https://github.com/vitessio/vitess.git"
  "https://github.com/rook/rook.git"
  "https://github.com/knative/serving.git"
  "https://github.com/dapr/dapr.git"
  "https://github.com/containers/podman.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/cert-manager/cert-manager.git"
  "https://github.com/spiffe/spire.git"
  "https://github.com/distribution/distribution.git"
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"
  "https://github.com/m3db/m3.git"
  "https://github.com/weaviate/weaviate.git"
  "https://github.com/metallb/metallb.git"
  "https://github.com/cilium/tetragon.git"
  "https://github.com/volcano-sh/volcano.git"
  "https://github.com/loft-sh/vcluster.git"
  "https://github.com/siderolabs/talos.git"
  "https://github.com/dragonflyoss/Dragonfly2.git"

  # === Java (Micrometer, JMX, Dropwizard, Big Data) ===
  "https://github.com/apache/doris.git"

  # === Python (ML Serving, Data Quality, Observability SDKs) ===
  "https://github.com/great-expectations/great_expectations.git"
  "https://github.com/bentoml/BentoML.git"
  "https://github.com/wandb/wandb.git"
  "https://github.com/Netflix/dispatch.git"
  "https://github.com/mage-ai/mage-ai.git"
  "https://github.com/feast-dev/feast.git"
  "https://github.com/SeldonIO/seldon-core.git"
  "https://github.com/Netflix/metaflow.git"
  "https://github.com/DataDog/integrations-core.git"
  "https://github.com/prometheus/client_python.git"
  "https://github.com/zulip/zulip.git"
  "https://github.com/DataDog/dd-trace-py.git"
  "https://github.com/kedro-org/kedro.git"

  # === Rust (Distributed DBs, Observability Pipelines) ===
  "https://github.com/tikv/tikv.git"
  "https://github.com/vectordotdev/vector.git"
  "https://github.com/MaterializeInc/materialize.git"
  "https://github.com/quickwit-oss/quickwit.git"
  "https://github.com/risingwavelabs/risingwave.git"
  "https://github.com/paritytech/polkadot-sdk.git"
  "https://github.com/aptos-labs/aptos-core.git"
  "https://github.com/neondatabase/neon.git"
  "https://github.com/surrealdb/surrealdb.git"
  "https://github.com/kata-containers/kata-containers.git"

  # === TypeScript / JavaScript (Low-Code, APM Agents, Feature Flags) ===
  "https://github.com/highlight/highlight.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/elastic/apm-agent-nodejs.git"

  # === C# / .NET (OTel SDK, Prometheus-net, Aspire) ===
  "https://github.com/dotnet/aspire.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/AppMetrics/AppMetrics.git"
  "https://github.com/NuGet/NuGetGallery.git"

  # === Elixir (Telemetry, Broadway, LiveView, Prometheus) ===
  "https://github.com/supabase/supavisor.git"
  "https://github.com/phoenixframework/phoenix_live_view.git"
  "https://github.com/dashbitco/broadway.git"
  "https://github.com/commanded/commanded.git"
  "https://github.com/electric-sql/electric.git"
)

# Deduplicate — some repos appear in multiple sections above
declare -A seen_urls
unique_repos=()
for url in "${REPOS[@]}"; do
  if [[ -z "${seen_urls[$url]+x}" ]]; then
    seen_urls[$url]=1
    unique_repos+=("$url")
  fi
done
REPOS=("${unique_repos[@]}")

# Basenames that appear more than once and need org-prefix to avoid directory collisions.
COLLISION_NAMES="server cli core kit"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPOS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)/repos2"
mkdir -p "$REPOS_DIR"

echo "Cloning ${#REPOS[@]} repositories into: $REPOS_DIR"
echo "(Active-findings-only subset from R53 Wave 2)"
echo ""

for url in "${REPOS[@]}"; do
  name=$(basename "$url" .git)

  # Handle name collisions by prefixing with org name.
  for collision in $COLLISION_NAMES; do
    if [ "$name" = "$collision" ]; then
      org=$(echo "$url" | sed -E "s|.*/([^/]+)/${collision}\.git\$|\1|")
      name="${org}-${collision}"
      break
    fi
  done

  dest="$REPOS_DIR/$name"

  if [ -d "$dest/.git" ]; then
    echo "[SKIP] $name — already exists"
    continue
  fi

  echo "[CLONE] $name ..."
  git clone --depth 1 "$url" "$dest" || echo "[FAIL] $name — clone failed, continuing..."
  echo ""
done

echo "Done. Cloned ${#REPOS[@]} repositories."
