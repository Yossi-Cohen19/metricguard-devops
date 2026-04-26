#!/usr/bin/env bash
# Clone all Wave 5 repos (200 repos) into repos5/
# Wave 5: telegraf_scanner, yaml_scanner, sql_scanner, json_scanner, hcl_scanner targets
# Wave 6: language diversity — Ruby, Kotlin, Scala, PHP, Elixir, Clojure, C++, Swift, HCL, TS, JS, Dart, Lua
# Usage: bash scripts/ec2/clone_all_5.sh
# Skips repos already cloned. Safe to re-run.

set -uo pipefail

REPOS=(
  # === Prometheus core exporters (yaml_scanner HIGH TP) ===
  "https://github.com/prometheus/node_exporter.git"
  "https://github.com/prometheus/alertmanager.git"
  "https://github.com/prometheus/blackbox_exporter.git"
  "https://github.com/prometheus/snmp_exporter.git"
  "https://github.com/prometheus/mysqld_exporter.git"
  "https://github.com/prometheus/pushgateway.git"
  "https://github.com/prometheus/statsd_exporter.git"
  "https://github.com/prometheus/jmx_exporter.git"
  "https://github.com/prometheus/haproxy_exporter.git"

  # === prometheus-operator ecosystem (yaml_scanner VERY HIGH TP) ===
  "https://github.com/prometheus-operator/prometheus-operator.git"
  "https://github.com/prometheus-operator/kube-prometheus.git"
  "https://github.com/prometheus-community/helm-charts.git"
  "https://github.com/prometheus-community/postgres_exporter.git"
  "https://github.com/prometheus-community/json_exporter.git"
  "https://github.com/prometheus-community/elasticsearch_exporter.git"
  "https://github.com/prometheus-community/kafka_exporter.git"
  "https://github.com/prometheus-community/windows_exporter.git"
  "https://github.com/prometheus-community/collectd_exporter.git"

  # === Kubernetes metrics infrastructure (yaml_scanner HIGH TP) ===
  "https://github.com/kubernetes/kube-state-metrics.git"
  "https://github.com/kubernetes-sigs/prometheus-adapter.git"
  "https://github.com/kubernetes-sigs/metrics-server.git"
  "https://github.com/kubernetes-sigs/custom-metrics-apiserver.git"
  "https://github.com/kubernetes/autoscaler.git"

  # === InfluxDB / Telegraf ecosystem (telegraf_scanner HIGH TP) ===
  "https://github.com/influxdata/telegraf-operator.git"
  "https://github.com/influxdata/community-templates.git"
  "https://github.com/influxdata/helm-charts.git"
  "https://github.com/influxdata/chronograf.git"

  # === Grafana ecosystem (json_scanner + yaml_scanner) ===
  "https://github.com/grafana/helm-charts.git"
  "https://github.com/grafana/jsonnet-libs.git"
  "https://github.com/grafana/agent.git"
  "https://github.com/grafana/grafonnet.git"
  "https://github.com/grafana/tanka.git"
  "https://github.com/grafana/k6-operator.git"
  "https://github.com/grafana/beyla.git"
  "https://github.com/grafana/synthetic-monitoring-agent.git"
  "https://github.com/grafana/dashboard-linter.git"
  "https://github.com/grafana/oncall.git"
  "https://github.com/grafana/grafana-ansible-collection.git"

  # === VictoriaMetrics (yaml_scanner) ===
  "https://github.com/VictoriaMetrics/operator.git"
  "https://github.com/VictoriaMetrics/helm-charts.git"

  # === OpenTelemetry (yaml_scanner HIGH TP) ===
  "https://github.com/open-telemetry/opentelemetry-operator.git"
  "https://github.com/open-telemetry/opentelemetry-demo.git"
  "https://github.com/open-telemetry/opentelemetry-configuration.git"

  # === SQL exporters + DB tools (sql_scanner VERY HIGH TP) ===
  "https://github.com/burningalchemist/sql_exporter.git"
  "https://github.com/liquibase/liquibase.git"
  "https://github.com/flyway/flyway.git"
  "https://github.com/ariga/atlas.git"
  "https://github.com/dolthub/dolt.git"
  "https://github.com/metabase/metabase.git"

  # === Cloud monitoring (json_scanner + yaml_scanner HIGH TP) ===
  "https://github.com/aws/amazon-cloudwatch-agent.git"
  "https://github.com/aws-observability/aws-otel-collector.git"
  "https://github.com/aws-observability/aws-for-fluent-bit.git"
  "https://github.com/aws-observability/observability-best-practices.git"
  "https://github.com/Azure/prometheus-collector.git"
  "https://github.com/Azure/azure-monitor-baseline-alerts.git"
  "https://github.com/GoogleCloudPlatform/monitoring-dashboard-samples.git"
  "https://github.com/GoogleCloudPlatform/prometheus-engine.git"
  "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"

  # === Terraform monitoring modules (hcl_scanner HIGH TP) ===
  "https://github.com/cloudposse/terraform-aws-cloudwatch-alarms.git"
  "https://github.com/terraform-aws-modules/terraform-aws-cloudwatch.git"

  # === Kubernetes operator Helm charts (yaml_scanner) ===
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
  "https://github.com/openshift/cluster-monitoring-operator.git"

  # === Monitoring platforms (mixed scanners) ===
  "https://github.com/netdata/netdata.git"
  "https://github.com/sensu/sensu-go.git"
  "https://github.com/oliver006/redis_exporter.git"
  "https://github.com/cloudflare/pint.git"
  "https://github.com/percona/pmm.git"
  "https://github.com/turbot/steampipe.git"
  "https://github.com/turbot/steampipe-plugin-aws.git"
  "https://github.com/turbot/steampipe-mod-aws-compliance.git"
  "https://github.com/google/mtail.git"
  "https://github.com/fluent/fluent-bit.git"
  "https://github.com/pganalyze/pganalyze-collector.git"

  # === Emerging observability platforms (yaml_scanner + json_scanner) ===
  "https://github.com/chaos-mesh/chaos-mesh.git"
  "https://github.com/falcosecurity/falcosidekick.git"
  "https://github.com/signoz/signoz.git"
  "https://github.com/uptrace/uptrace.git"
  "https://github.com/coroot/coroot.git"
  "https://github.com/openobserve/openobserve.git"
  "https://github.com/elastic/elastic-agent.git"
  "https://github.com/fluxcd/helm-controller.git"
  "https://github.com/crossplane/provider-aws.git"
  "https://github.com/awslabs/aws-cloudformation-templates.git"

  # === SQL / DB tools (FP tests) ===
  "https://github.com/dbcli/pgcli.git"
  "https://github.com/sosedoff/pgweb.git"
  "https://github.com/amacneil/dbmate.git"

  # === FP tests (should NOT fire) ===
  "https://github.com/nektos/act.git"
  "https://github.com/open-policy-agent/conftest.git"
  "https://github.com/anchore/grype.git"
  "https://github.com/aquasecurity/trivy-operator.git"
  "https://github.com/hashicorp/terraform-cdk.git"

  # === Go — gRPC / metrics libraries (HIGH TP) ===
  "https://github.com/grpc-ecosystem/grpc-gateway.git"
  "https://github.com/grpc-ecosystem/go-grpc-middleware.git"
  "https://github.com/grpc-ecosystem/go-grpc-prometheus.git"
  "https://github.com/open-telemetry/opentelemetry-go-contrib.git"
  "https://github.com/hashicorp/go-metrics.git"
  "https://github.com/armon/go-metrics.git"
  "https://github.com/rcrowley/go-metrics.git"
  "https://github.com/prometheus/common.git"
  "https://github.com/cilium/hubble.git"

  # === Rust — databases / streaming / networking ===
  "https://github.com/influxdata/influxdb_iox.git"
  "https://github.com/readysettech/readyset.git"
  "https://github.com/ArroyoSystems/arroyo.git"
  "https://github.com/CnosDB/cnosdb.git"
  "https://github.com/dani-garcia/vaultwarden.git"
  "https://github.com/apache/arrow-rs.git"
  "https://github.com/temporalio/sdk-core.git"
  "https://github.com/cloudflare/boringtun.git"

  # === Ruby — metrics / queue / web (HIGH TP) ===
  "https://github.com/mperham/sidekiq.git"
  "https://github.com/Shopify/statsd-instrument.git"
  "https://github.com/DataDog/dogstatsd-ruby.git"
  "https://github.com/prometheus/client_ruby.git"
  "https://github.com/ruby-grape/grape.git"
  "https://github.com/resque/resque.git"
  "https://github.com/elastic/elasticsearch-ruby.git"
  "https://github.com/github/scientist.git"

  # === Kotlin — gRPC / coroutines / AWS SDK ===
  "https://github.com/cashapp/sqldelight.git"
  "https://github.com/grpc/grpc-kotlin.git"
  "https://github.com/InsertKoinIO/koin.git"
  "https://github.com/Kotlin/kotlinx.coroutines.git"
  "https://github.com/awslabs/aws-sdk-kotlin.git"
  "https://github.com/Kotlin/kotlinx.serialization.git"
  "https://github.com/ktorio/ktor.git"

  # === Scala — ZIO / streaming ===
  "https://github.com/zio/zio.git"
  "https://github.com/zio/zio-kafka.git"
  "https://github.com/zio/zio-telemetry.git"
  "https://github.com/spotify/scio.git"
  "https://github.com/twitter/algebird.git"
  "https://github.com/typelevel/doobie.git"

  # === PHP — e-commerce / CMS / ORM ===
  "https://github.com/PrestaShop/PrestaShop.git"
  "https://github.com/moodle/moodle.git"
  "https://github.com/api-platform/api-platform.git"
  "https://github.com/doctrine/orm.git"
  "https://github.com/nikic/PHP-Parser.git"
  "https://github.com/Seldaek/monolog.git"

  # === Elixir — HTTP / DB / PubSub ===
  "https://github.com/sneako/finch.git"
  "https://github.com/elixir-tesla/tesla.git"
  "https://github.com/elixir-ecto/postgrex.git"
  "https://github.com/phoenixframework/phoenix_pubsub.git"

  # === Clojure — HTTP / DB / streaming ===
  "https://github.com/ring-clojure/ring.git"
  "https://github.com/metosin/reitit.git"
  "https://github.com/xtdb/xtdb.git"
  "https://github.com/http-kit/http-kit.git"

  # === C++ — metrics / databases (HIGH TP) ===
  "https://github.com/jupp0r/prometheus-cpp.git"
  "https://github.com/vesoft-inc/nebula.git"
  "https://github.com/StarRocks/starrocks.git"
  "https://github.com/sogou/workflow.git"
  "https://github.com/google/benchmark.git"
  "https://github.com/catchorg/Catch2.git"

  # === Java — tracing / Micrometer (VERY HIGH TP) ===
  "https://github.com/micrometer-metrics/micrometer-tracing.git"
  "https://github.com/micronaut-projects/micronaut-micrometer.git"
  "https://github.com/OpenAPITools/openapi-generator.git"
  "https://github.com/google/gson.git"
  "https://github.com/assertj/assertj-core.git"
  "https://github.com/Stirling-Tools/Stirling-PDF.git"
  "https://github.com/lucko/spark.git"
  "https://github.com/openzipkin/zipkin.git"

  # === Swift — server / metrics (HIGH TP) ===
  "https://github.com/swift-server/swift-prometheus.git"
  "https://github.com/swift-server/swift-statsd-client.git"
  "https://github.com/Kitura/Kitura.git"
  "https://github.com/nicklockwood/SwiftFormat.git"

  # === HCL / Terraform tools (FP tests) ===
  "https://github.com/aquasecurity/tfsec.git"
  "https://github.com/terraform-linters/tflint.git"
  "https://github.com/GoogleCloudPlatform/terraformer.git"
  "https://github.com/cycloidio/terracognita.git"
  "https://github.com/hashicorp/terraform-provider-azuread.git"
  "https://github.com/cloudskiff/driftctl.git"
  "https://github.com/hashicorp/terraform-provider-random.git"

  # === TypeScript — edge / serverless / state ===
  "https://github.com/trigger-dev/trigger.dev.git"
  "https://github.com/inngest/inngest.git"
  "https://github.com/unkeyed/unkey.git"
  "https://github.com/withastro/astro.git"
  "https://github.com/pmndrs/zustand.git"
  "https://github.com/planetscale/database-js.git"
  "https://github.com/grpc/grpc-web.git"

  # === JavaScript — analytics / RUM SDKs (HIGH TP) ===
  "https://github.com/posthog/posthog-js.git"
  "https://github.com/mixpanel/mixpanel-js.git"
  "https://github.com/amplitude/Amplitude-JavaScript.git"
  "https://github.com/DataDog/browser-sdk.git"

  # === C# — distributed / monitoring (HIGH TP) ===
  "https://github.com/microsoft/durabletask.git"
  "https://github.com/Azure/azure-signalr.git"
  "https://github.com/dotnet/dotnet-monitor.git"
  "https://github.com/microsoft/kiota.git"

  # === Dart — OTel / HTTP ===
  "https://github.com/open-telemetry/opentelemetry-dart.git"
  "https://github.com/dart-lang/http.git"

  # === Python — AI / observability (HIGH TP) ===
  "https://github.com/huggingface/accelerate.git"
  "https://github.com/Arize-ai/phoenix.git"
  "https://github.com/open-telemetry/opentelemetry-python-contrib.git"
  "https://github.com/pydantic/pydantic-settings.git"

  # === Lua — networking / runtime (FP tests) ===
  "https://github.com/keplerproject/luasocket.git"
  "https://github.com/luvit/luvit.git"
)

# Basenames that collide across orgs — org prefix will be prepended
COLLISION_NAMES="helm-charts charts operator agent http orm ring common connect"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPOS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)/repos5"
mkdir -p "$REPOS_DIR"

total=${#REPOS[@]}
echo "Cloning $total Wave 5 repositories into: $REPOS_DIR"
echo ""

cloned=0
skipped=0
failed=0

for url in "${REPOS[@]}"; do
  name=$(basename "$url" .git)

  # Apply org-prefix for collision names
  for collision in $COLLISION_NAMES; do
    if [ "$name" = "$collision" ]; then
      org=$(echo "$url" | sed -E "s|.*/([^/]+)/${collision}\.git\$|\1|")
      name="${org}-${collision}"
      break
    fi
  done

  dest="$REPOS_DIR/$name"

  if [ -d "$dest/.git" ]; then
    echo "[SKIP] $name — already cloned"
    skipped=$((skipped + 1))
    continue
  fi

  echo "[CLONE] $name ..."
  if git clone --depth 1 "$url" "$dest" 2>&1; then
    cloned=$((cloned + 1))
  else
    echo "[FAIL]  $name — clone failed, continuing..."
    failed=$((failed + 1))
  fi
done

echo ""
echo "Done. Cloned: $cloned  Skipped: $skipped  Failed: $failed  Total: $total"
