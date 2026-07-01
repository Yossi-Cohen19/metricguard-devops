#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Recover Failed / Partial / Missing Shards
#
# Companion to `open_ec2_active_findings_scan.sh`. Detects shards that
# either never produced a `_DONE` marker in S3, or produced one with
# a partial report count (e.g., spot-instance SIGTERM mid-scan), and
# re-launches just those shards.
#
# Uses SPOT instances (same as the main launcher) — cost-efficient.
# If a recovery shard is itself spot-killed, simply re-run this script
# and it will detect the partial result and re-launch.
#
# Usage:
#   bash scripts/ec2/recover_ec2_failed_shards.sh <round>                  # auto-detect + launch
#   bash scripts/ec2/recover_ec2_failed_shards.sh <round> --dry-run        # auto-detect only
#   bash scripts/ec2/recover_ec2_failed_shards.sh <round> 14 18 22         # explicit
#
# Examples:
#   bash scripts/ec2/recover_ec2_failed_shards.sh round905 --dry-run
#   bash scripts/ec2/recover_ec2_failed_shards.sh round905
#   bash scripts/ec2/recover_ec2_failed_shards.sh round905 14
#
# Auto-detection rules (ALL must be true to recover a shard):
#   1. The shard's ORIGINAL EC2 instance is NOT in `pending`/`running`/
#      `shutting-down` state (i.e., not still scanning). This prevents
#      duplicating work for shards that simply haven't finished yet.
#   2. ONE of:
#      a. No _DONE marker in S3 (instance died early or upload failed), OR
#      b. _DONE present but reports < expected (spot reclaim mid-scan), OR
#      c. _DONE marker says SHARD_*_FAILED.
#
# The original-instance check uses the EC2 tag
# `Name=metricguard-<round>-active-S<N>` set by the main launcher.
# Explicit shard list bypasses both checks (use with care).
#
# Uploads to the SAME S3 prefix (`round905/shard-S<N>/`), overwriting
# any partial uploads from the previous attempt. Subsequent analysis
# sees a complete result set.
#
# IMPORTANT: this script duplicates REPOS / SHARD_SIZES / SHARD_STARTS
# from `open_ec2_active_findings_scan.sh`. Keep them in sync after
# rebalances.
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

# ── Config ────────────────────────────────────────────────────────
INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"
REGION="us-east-1"
WORKERS=62
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
SCAN_TIMEOUT=7200
DISK_SIZE=400
NUM_SHARDS=28

ROUND="${1:?usage: recover_ec2_failed_shards.sh <round> [--dry-run | shard_numbers...]}"
shift || true

DRY_RUN=0
EXPLICIT_SHARDS=()
for arg in "$@"; do
  case "$arg" in
    --dry-run|-n) DRY_RUN=1 ;;
    [0-9]*) EXPLICIT_SHARDS+=("$arg") ;;
    *) echo "Skipping unknown arg: $arg" ;;
  esac
done

# ── Shard definitions (must match open_ec2_active_findings_scan.sh) ──
SHARD_SIZES=(13 14 14 14 12 13 13 13 13 12 10 12 13 13 13 13 11 11 13 13 13 13 14 12 12 13 13 13)
SHARD_STARTS=(0 13 27 41 55 67 80 93 106 119 131 141 153 166 179 192 205 216 227 240 253 266 279 293 305 317 330 343)
# COLLISION_NAMES is auto-detected from REPOS below (was hardcoded "flux").

REPOS=(
  # ── S1 (13) ─ K8s ecosystem ────────────────────────────────────
  "https://github.com/kubernetes/kubernetes.git"
  "https://github.com/kubernetes/ingress-nginx.git"
  "https://github.com/kubernetes/apiserver.git"
  "https://github.com/kubernetes-sigs/cluster-api.git"
  "https://github.com/kubernetes-sigs/aws-load-balancer-controller.git"
  "https://github.com/kubernetes-sigs/external-dns.git"
  "https://github.com/kubernetes-sigs/prometheus-adapter.git"
  "https://github.com/fabric8io/kubernetes-client.git"
  "https://github.com/kedacore/keda.git"
  "https://github.com/kyverno/kyverno.git"
  "https://github.com/cert-manager/cert-manager.git"
  "https://github.com/kata-containers/kata-containers.git"
  "https://github.com/apache/doris.git"
  # ── S2 (14) ─ Python ML/AI ─────────────────────────────────────
  "https://github.com/tensorflow/tensorflow.git"
  "https://github.com/ray-project/ray.git"
  "https://github.com/vllm-project/vllm.git"
  "https://github.com/pytorch/serve.git"
  "https://github.com/dagster-io/dagster.git"
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/mage-ai/mage-ai.git"
  "https://github.com/BerriAI/litellm.git"
  "https://github.com/agentops-ai/agentops.git"
  "https://github.com/determined-ai/determined.git"
  "https://github.com/skypilot-org/skypilot.git"
  "https://github.com/Arize-ai/phoenix.git"
  "https://github.com/great-expectations/great_expectations.git"
  "https://github.com/marqo-ai/marqo.git"
  # ── S3 (14) ─ C# / .NET ────────────────────────────────────────
  "https://github.com/dotnet/runtime.git"
  "https://github.com/dotnet/aspnetcore.git"
  "https://github.com/dotnet/aspire.git"
  "https://github.com/dotnet/orleans.git"
  "https://github.com/dotnet/maui.git"
  "https://github.com/dotnet/dotnet-monitor.git"
  "https://github.com/microsoft/ApplicationInsights-dotnet.git"
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/AppMetrics/AppMetrics.git"
  "https://github.com/MassTransit/MassTransit.git"
  "https://github.com/App-vNext/Polly.git"
  "https://github.com/Quartznet/quartznet.git"
  "https://github.com/JasperFx/marten.git"
  "https://github.com/Cysharp/MagicOnion.git"
  # ── S4 (14) ─ Python apps/ops ──────────────────────────────────
  "https://github.com/home-assistant/core.git"
  "https://github.com/apache/airflow.git"
  "https://github.com/ansible/awx.git"
  "https://github.com/wagtail/wagtail.git"
  "https://github.com/zulip/zulip.git"
  "https://github.com/frappe/frappe.git"
  "https://github.com/cloud-custodian/cloud-custodian.git"
  "https://github.com/certbot/certbot.git"
  "https://github.com/robusta-dev/robusta.git"
  "https://github.com/getsentry/snuba.git"
  "https://github.com/elastic/apm-agent-python.git"
  "https://github.com/DataDog/dd-trace-py.git"
  "https://github.com/open-telemetry/opentelemetry-python"
  "https://github.com/celery/kombu.git"
  # ── S5 (12) ─ Apache Java big data ─────────────────────────────
  "https://github.com/apache/flink.git"
  "https://github.com/apache/pulsar.git"
  "https://github.com/apache/hudi.git"
  "https://github.com/apache/iceberg.git"
  "https://github.com/apache/hive.git"
  "https://github.com/apache/samza.git"
  "https://github.com/apache/rocketmq.git"
  "https://github.com/apache/beam.git"
  "https://github.com/apache/nifi.git"
  "https://github.com/apache/geode.git"
  "https://github.com/apache/ozone.git"
  "https://github.com/apache/cassandra.git"
  # ── S6 (13) ─ Java enterprise ──────────────────────────────────
  "https://github.com/elastic/elasticsearch.git"
  "https://github.com/elastic/go-elasticsearch.git"
  "https://github.com/prometheus-community/elasticsearch_exporter.git"
  "https://github.com/grpc/grpc-java.git"
  "https://github.com/spring-projects/spring-boot.git"
  "https://github.com/spring-projects/spring-framework.git"
  "https://github.com/spring-projects/spring-amqp.git"
  "https://github.com/spring-projects/spring-batch.git"
  "https://github.com/micrometer-metrics/micrometer.git"
  "https://github.com/dropwizard/dropwizard.git"
  "https://github.com/dropwizard/metrics.git"
  "https://github.com/camunda/camunda.git"
  "https://github.com/camunda/zeebe.git"
  # ── S7 (13) ─ TypeScript large apps ────────────────────────────
  "https://github.com/n8n-io/n8n.git"
  "https://github.com/windmill-labs/windmill.git"
  "https://github.com/appsmithorg/appsmith.git"
  "https://github.com/directus/directus.git"
  "https://github.com/Budibase/budibase.git"
  "https://github.com/supabase/supabase.git"
  "https://github.com/vercel/next.js.git"
  "https://github.com/redwoodjs/redwood.git"
  "https://github.com/RocketChat/Rocket.Chat.git"
  "https://github.com/TryGhost/Ghost.git"
  "https://github.com/ToolJet/ToolJet.git"
  "https://github.com/langfuse/langfuse.git"
  "https://github.com/laudspeaker/laudspeaker.git"
  # ── S8 (13) ─ Go K8s / HashiCorp ───────────────────────────────
  "https://github.com/rancher/rancher.git"
  "https://github.com/rancher/fleet.git"
  "https://github.com/k3s-io/k3s.git"
  "https://github.com/hashicorp/vault.git"
  "https://github.com/hashicorp/consul.git"
  "https://github.com/hashicorp/nomad.git"
  "https://github.com/hashicorp/nomad-autoscaler.git"
  "https://github.com/hashicorp/boundary.git"
  "https://github.com/hashicorp/serf.git"
  "https://github.com/hashicorp/go-metrics.git"
  "https://github.com/gravitational/teleport.git"
  "https://github.com/tailscale/tailscale.git"
  "https://github.com/pomerium/pomerium.git"
  # ── S9 (13) ─ Argo / GitOps ────────────────────────────────────
  "https://github.com/gitlabhq/gitlabhq.git"
  "https://github.com/concourse/concourse.git"
  "https://github.com/argoproj/argo-cd.git"
  "https://github.com/argoproj/argo-workflows.git"
  "https://github.com/argoproj/argo-rollouts.git"
  "https://github.com/argoproj/argo-events.git"
  "https://github.com/runatlantis/atlantis.git"
  "https://github.com/akuity/kargo.git"
  "https://github.com/fluxcd/flagger.git"
  "https://github.com/fluxcd/flux.git"
  "https://github.com/open-policy-agent/gatekeeper.git"
  "https://github.com/open-policy-agent/opa.git"
  "https://github.com/crossplane/crossplane.git"
  # ── S10 (12) ─ Python ops/monitoring ───────────────────────────
  "https://github.com/saltstack/salt.git"
  "https://github.com/Odoo/odoo.git"
  "https://github.com/feast-dev/feast.git"
  "https://github.com/getsentry/sentry.git"
  "https://github.com/pyroscope-io/pyroscope.git"
  "https://github.com/openobserve/openobserve.git"
  "https://github.com/signoz/signoz.git"
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"
  "https://github.com/VictoriaMetrics/operator.git"
  "https://github.com/VictoriaMetrics/helm-charts.git"
  "https://github.com/uptrace/uptrace.git"
  "https://github.com/jina-ai/jina.git"
  # ── S11 (10) ─ C++ DB engines ──────────────────────────────────
  "https://github.com/CnosDB/cnosdb.git"
  "https://github.com/MaterializeInc/materialize.git"
  "https://github.com/readysettech/readyset.git"
  "https://github.com/risingwavelabs/risingwave.git"
  "https://github.com/surrealdb/surrealdb.git"
  "https://github.com/xtdb/xtdb.git"
  "https://github.com/yugabyte/yugabyte-db.git"
  "https://github.com/neondatabase/neon.git"
  "https://github.com/apache/dubbo.git"
  "https://github.com/apache/dubbo-go.git"
  # ── S12 (12) ─ Rust systems ────────────────────────────────────
  "https://github.com/tikv/tikv.git"
  "https://github.com/tikv/pd.git"
  "https://github.com/paradigmxyz/reth.git"
  "https://github.com/paritytech/polkadot.git"
  "https://github.com/paritytech/polkadot-sdk.git"
  "https://github.com/paritytech/substrate.git"
  "https://github.com/autometrics-dev/autometrics-rs.git"
  "https://github.com/vectordotdev/vector.git"
  "https://github.com/apollographql/router.git"
  "https://github.com/open-telemetry/opentelemetry-rust.git"
  "https://github.com/meilisearch/meilisearch.git"
  "https://github.com/vlang/v.git"
  # ── S13 (13) ─ Go databases ────────────────────────────────────
  "https://github.com/cockroachdb/cockroach.git"
  "https://github.com/vitessio/vitess.git"
  "https://github.com/planetscale/vitess-operator.git"
  "https://github.com/coder/coder.git"
  "https://github.com/minio/minio.git"
  "https://github.com/distribution/distribution.git"
  "https://github.com/ipfs/kubo.git"
  "https://github.com/codenotary/immudb.git"
  "https://github.com/etcd-io/etcd.git"
  "https://github.com/rclone/rclone.git"
  "https://github.com/hyperledger/fabric.git"
  "https://github.com/zeromicro/go-zero.git"
  "https://github.com/FerretDB/FerretDB.git"
  # ── S14 (13) ─ Go service mesh ─────────────────────────────────
  "https://github.com/pingcap/tidb.git"
  "https://github.com/dapr/dapr.git"
  "https://github.com/linkerd/linkerd2.git"
  "https://github.com/istio/istio.git"
  "https://github.com/envoyproxy/gateway.git"
  "https://github.com/emissary-ingress/emissary.git"
  "https://github.com/solo-io/gloo.git"
  "https://github.com/projectcontour/contour.git"
  "https://github.com/projectcalico/calico.git"
  "https://github.com/cilium/cilium.git"
  "https://github.com/cilium/tetragon.git"
  "https://github.com/chaos-mesh/chaos-mesh.git"
  "https://github.com/liqotech/liqo.git"
  # ── S15 (13) ─ AI/vector/distributed ───────────────────────────
  "https://github.com/milvus-io/milvus.git"
  "https://github.com/weaviate/weaviate.git"
  "https://github.com/aptos-labs/aptos-core.git"
  "https://github.com/cosmos/cosmos-sdk.git"
  "https://github.com/dragonflyoss/Dragonfly2.git"
  "https://github.com/pixie-io/pixie.git"
  "https://github.com/kserve/kserve.git"
  "https://github.com/kubeflow/pipelines.git"
  "https://github.com/volcano-sh/volcano.git"
  "https://github.com/dexidp/dex.git"
  "https://github.com/authzed/spicedb.git"
  "https://github.com/spiffe/spire.git"
  "https://github.com/openfga/openfga.git"
  # ── S16 (13) ─ APM tracing ─────────────────────────────────────
  "https://github.com/DataDog/datadog-agent.git"
  "https://github.com/DataDog/datadog-operator.git"
  "https://github.com/DataDog/dd-trace-go.git"
  "https://github.com/DataDog/dd-trace-java.git"
  "https://github.com/DataDog/dd-trace-js.git"
  "https://github.com/jaegertracing/jaeger.git"
  "https://github.com/grafana/tempo.git"
  "https://github.com/grafana/mimir.git"
  "https://github.com/cortexproject/cortex.git"
  "https://github.com/thanos-io/thanos.git"
  "https://github.com/grafana/loki.git"
  "https://github.com/grafana/alloy.git"
  "https://github.com/grafana/beyla.git"
  # ── S17 (11) ─ Prometheus exporters ────────────────────────────
  "https://github.com/DataDog/integrations-core.git"
  "https://github.com/prometheus/prometheus.git"
  "https://github.com/prometheus/node_exporter.git"
  "https://github.com/prometheus/mysqld_exporter.git"
  "https://github.com/prometheus/snmp_exporter.git"
  "https://github.com/prometheus/statsd_exporter.git"
  "https://github.com/prometheus/client_golang.git"
  "https://github.com/prometheus-community/postgres_exporter.git"
  "https://github.com/prometheus-community/json_exporter.git"
  "https://github.com/prometheus-community/windows_exporter.git"
  "https://github.com/ydb-platform/ydb.git"
  # ── S18 (11) ─ grafana metrics ecosystem ────────────────────────
  "https://github.com/grafana/grafana.git"
  "https://github.com/grafana/agent.git"
  "https://github.com/grafana/k6.git"
  "https://github.com/grafana/grafana-operator.git"
  "https://github.com/grafana/faro-web-sdk.git"
  "https://github.com/grafana/jsonnet-libs.git"
  "https://github.com/grafana/synthetic-monitoring-agent.git"
  "https://github.com/oliver006/redis_exporter.git"
  "https://github.com/danielqsj/kafka_exporter.git"
  "https://github.com/atlassian/gostatsd.git"
  "https://github.com/timescale/promscale.git"
  # ── S19 (13) ─ Java enterprise ─────────────────────────────────
  "https://github.com/apache/shardingsphere.git"
  "https://github.com/apache/camel-k.git"
  "https://github.com/keycloak/keycloak.git"
  "https://github.com/SonarSource/sonarqube.git"
  "https://github.com/hazelcast/hazelcast-jet.git"
  "https://github.com/infinispan/infinispan.git"
  "https://github.com/grpc-ecosystem/go-grpc-middleware.git"
  "https://github.com/grpc-ecosystem/go-grpc-prometheus.git"
  "https://github.com/zalando/nakadi.git"
  "https://github.com/zalando/skipper.git"
  "https://github.com/alibaba/nacos.git"
  "https://github.com/strimzi/strimzi-kafka-operator.git"
  "https://github.com/apache/pinot.git"
  # ── S20 (13) ─ OpenTelemetry / AWS observability ───────────────
  "https://github.com/newrelic/newrelic-java-agent.git"
  "https://github.com/open-telemetry/opentelemetry-java-instrumentation.git"
  "https://github.com/open-telemetry/opentelemetry-java-contrib.git"
  "https://github.com/open-telemetry/opentelemetry-operator.git"
  "https://github.com/open-telemetry/opentelemetry-collector.git"
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"
  "https://github.com/open-telemetry/opentelemetry-demo.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/open-telemetry/opentelemetry-go-contrib.git"
  "https://github.com/open-telemetry/opentelemetry-helm-charts.git"
  "https://github.com/aws-observability/aws-otel-collector.git"
  "https://github.com/aws-observability/observability-best-practices.git"
  "https://github.com/kubecost/opencost.git"
  # ── S21 (13) ─ Go infra/networking ─────────────────────────────
  "https://github.com/goharbor/harbor.git"
  "https://github.com/coredns/coredns.git"
  "https://github.com/containerd/containerd.git"
  "https://github.com/crowdsecurity/crowdsec.git"
  "https://github.com/falcosecurity/falcosidekick.git"
  "https://github.com/netbirdio/netbird.git"
  "https://github.com/sensu/sensu-go.git"
  "https://github.com/centrifugal/centrifugo.git"
  "https://github.com/flipt-io/flipt.git"
  "https://github.com/trufflesecurity/trufflehog.git"
  "https://github.com/tsenart/vegeta.git"
  "https://github.com/cloudflare/cloudflared.git"
  "https://github.com/StarRocks/starrocks.git"
  # ── S22 (13) ─ Java APM / Netflix ──────────────────────────────
  "https://github.com/kamon-io/kamon.git"
  "https://github.com/micronaut-projects/micronaut-micrometer.git"
  "https://github.com/eclipse/microprofile-metrics.git"
  "https://github.com/oracle/helidon.git"
  "https://github.com/resilience4j/resilience4j.git"
  "https://github.com/Netflix/genie.git"
  "https://github.com/Netflix/mantis.git"
  "https://github.com/Netflix/zuul.git"
  "https://github.com/line/armeria.git"
  "https://github.com/seata/seata.git"
  "https://github.com/sofastack/sofa-rpc.git"
  "https://github.com/OpenFeign/feign.git"
  "https://github.com/reactor/reactor-core.git"
  # ── S23 (14) ─ Elixir/Ruby/Swift ───────────────────────────────
  "https://github.com/microsoft/vscode.git"
  "https://github.com/phoenixframework/phoenix_live_view.git"
  "https://github.com/dashbitco/broadway.git"
  "https://github.com/nerves-hub/nerves_hub_web.git"
  "https://github.com/supabase/realtime.git"
  "https://github.com/supabase/supavisor.git"
  "https://github.com/electric-sql/electric.git"
  "https://github.com/http4k/http4k.git"
  "https://github.com/http4s/http4s.git"
  "https://github.com/softwaremill/tapir.git"
  "https://github.com/hummingbird-project/hummingbird.git"
  "https://github.com/apple/swift-metrics.git"
  "https://github.com/vapor/vapor.git"
  "https://github.com/hyperf/hyperf.git"
  # ── S24 (12) ─ TS/JS observability ─────────────────────────────
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/metriport/metriport.git"
  "https://github.com/artilleryio/artillery.git"
  "https://github.com/wundergraph/cosmo.git"
  "https://github.com/hatchet-dev/hatchet.git"
  "https://github.com/documenso/documenso.git"
  "https://github.com/mem0ai/mem0.git"
  "https://github.com/inngest/inngest.git"
  "https://github.com/Infisical/infisical.git"
  "https://github.com/mattermost/mattermost.git"
  "https://github.com/bitwarden/clients.git"
  # ── S25 (12) ─ time-series stack ───────────────────────────────
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/influxdata/kapacitor.git"
  "https://github.com/influxdata/chronograf.git"
  "https://github.com/influxdata/flux.git"
  "https://github.com/influxdata/community-templates.git"
  "https://github.com/m3db/m3.git"
  "https://github.com/circonus-labs/circonus-unified-agent.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/jenkinsci/prometheus-plugin.git"
  "https://github.com/Azure/prometheus-collector.git"
  "https://github.com/open-telemetry/opentelemetry-cpp.git"
  "https://github.com/apache/kafka.git"
  # ── S26 (13) ─ Java IoT / enterprise ───────────────────────────
  "https://github.com/thingsboard/thingsboard.git"
  "https://github.com/openhab/openhab-core.git"
  "https://github.com/eclipse/ditto.git"
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/neo4j/neo4j.git"
  "https://github.com/apache/solr.git"
  "https://github.com/wildfly/wildfly.git"
  "https://github.com/openrewrite/rewrite.git"
  "https://github.com/mysql-net/MySqlConnector.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/Azure/azure-webjobs-sdk.git"
  "https://github.com/NuGet/NuGetGallery.git"
  "https://github.com/Stirling-Tools/Stirling-PDF.git"
  # ── S27 (13) ─ Go networking/K8s ───────────────────────────────
  "https://github.com/traefik/traefik.git"
  "https://github.com/caddyserver/caddy.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/bitnami/charts.git"
  "https://github.com/knative/eventing.git"
  "https://github.com/external-secrets/external-secrets.git"
  "https://github.com/clastix/kamaji.git"
  "https://github.com/loft-sh/vcluster.git"
  "https://github.com/3scale/apicast.git"
  "https://github.com/metallb/metallb.git"
  "https://github.com/rook/rook.git"
  "https://github.com/ory/oathkeeper.git"
  "https://github.com/apache/hadoop.git"
  # ── S28 (13) ─ remaining mixed ─────────────────────────────────
  "https://github.com/netdata/netdata.git"
  "https://github.com/apache/apisix.git"
  "https://github.com/triton-inference-server/server.git"
  "https://github.com/Shopify/sarama.git"
  "https://github.com/temporalio/sdk-go.git"
  "https://github.com/temporalio/sdk-java.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/SeldonIO/seldon-core.git"
  "https://github.com/syncthing/syncthing.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/redpanda-data/connect.git"
  "https://github.com/APITable/apitable.git"
  "https://github.com/open-feature/flagd.git"
)

# Auto-detect cross-org basename collisions (bash 3.2 compatible — no assoc
# arrays); colliding basenames get org-prefixed in the clone loop. Replaces the
# former hardcoded "flux" (2026-06-27, matches open_ec2_active_findings_scan.sh).
COLLISION_NAMES="$(
  for _u in "${REPOS[@]}"; do
    _bn="$(basename "$_u" .git)"
    _org="$(printf '%s\n' "$_u" | sed -E 's|.*github\.com/([^/]+)/.*|\1|')"
    printf '%s %s\n' "$_bn" "$_org"
  done | sort -u | awk '{print $1}' | uniq -d | tr '\n' ' ' | sed -E 's/ +$//'
)"
echo ">>> Auto-detected collision basenames: ${COLLISION_NAMES:-<none>}"

# ── Helper: check if the ORIGINAL EC2 instance for a shard is still active ──
# Returns 0 if there's a still-running original instance (DON'T recover yet).
# Returns 1 if no original instance is alive (safe to recover).
is_original_alive() {
  local shard="$1"
  local tag_name="metricguard-${ROUND}-active-S${shard}"
  local states
  states=$(aws ec2 describe-instances --region "$REGION" \
    --filters "Name=tag:Name,Values=${tag_name}" \
              "Name=instance-state-name,Values=pending,running,shutting-down" \
    --query 'Reservations[*].Instances[*].InstanceId' \
    --output text 2>/dev/null)
  [ -n "$states" ]
}

# ── Auto-detect failed shards (or use explicit list) ──────────────
TARGET_SHARDS=()
if [ "${#EXPLICIT_SHARDS[@]}" -gt 0 ]; then
  echo "Mode: explicit — recovering shards: ${EXPLICIT_SHARDS[*]}"
  echo "  (skipping original-instance liveness check)"
  for s in "${EXPLICIT_SHARDS[@]}"; do
    if [ "$s" -ge 1 ] && [ "$s" -le "$NUM_SHARDS" ] 2>/dev/null; then
      TARGET_SHARDS+=("$s")
    else
      echo "  Skipping invalid shard: $s"
    fi
  done
else
  echo "Mode: auto-detect — scanning S3 + EC2 for failed/partial shards in ${ROUND}..."
  for SHARD in $(seq 1 $NUM_SHARDS); do
    expected=${SHARD_SIZES[$((SHARD - 1))]}
    done_obj="${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE"
    done_content=$(aws s3 cp "$done_obj" - --region "$REGION" 2>/dev/null || echo "")

    # Determine if shard needs recovery based on S3 state
    needs_recovery=0
    reason=""
    if [ -z "$done_content" ]; then
      needs_recovery=1; reason="no _DONE marker"
    elif echo "$done_content" | grep -q "FAILED"; then
      needs_recovery=1; reason="FAILED marker — $done_content"
    else
      actual=$(echo "$done_content" | grep -oE "reports=[0-9]+" | grep -oE "[0-9]+" | head -1)
      actual="${actual:-0}"
      if [ "$actual" -lt "$expected" ]; then
        needs_recovery=1; reason="partial ($actual/$expected reports — likely spot reclaim)"
      fi
    fi

    if [ "$needs_recovery" -eq 0 ]; then
      continue
    fi

    # Liveness gate: only recover if the original instance is no longer alive.
    if is_original_alive "$SHARD"; then
      echo "  S${SHARD}: $reason — BUT original instance still active, skipping"
      continue
    fi

    echo "  S${SHARD}: $reason"
    TARGET_SHARDS+=("$SHARD")
  done
fi

if [ "${#TARGET_SHARDS[@]}" -eq 0 ]; then
  echo "No shards need recovery. ${ROUND} is complete."
  exit 0
fi

echo ""
echo "================================================================"
echo "  Recovery plan: ${#TARGET_SHARDS[@]} shard(s) — ${TARGET_SHARDS[*]}"
echo "  Round: ${ROUND}"
echo "  Instance type: ${INSTANCE_TYPE} SPOT (~\$0.60/hr each)"
echo "  Cost (est.): ~\$$(printf '%.2f' $(echo "${#TARGET_SHARDS[@]} * 0.60 * 3" | bc)) for ${#TARGET_SHARDS[@]} shards × ~3hr"
echo "  S3 destination (overwrites partial): ${S3_BUCKET}/${ROUND}/"
echo "  Note: if any spot-killed mid-scan, just re-run this script."
echo "================================================================"
echo ""

if [ "$DRY_RUN" -eq 1 ]; then
  echo "DRY RUN — would launch ${#TARGET_SHARDS[@]} recovery instances. Skipping launch."
  exit 0
fi

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

# ── AWS prerequisites ─────────────────────────────────────────────
AMI_ID=$(aws ec2 describe-images \
  --region "$REGION" \
  --owners amazon \
  --filters "Name=name,Values=al2023-ami-2023*-arm64" "Name=state,Values=available" \
  --query 'Images | sort_by(@, &CreationDate) | [-1].ImageId' \
  --output text)
echo "AMI (ARM64): $AMI_ID"

VPC_ID=$(aws ec2 describe-subnets --region "$REGION" --subnet-ids "$SUBNET_ID" \
  --query 'Subnets[0].VpcId' --output text)

SG_ID=$(aws ec2 describe-security-groups --region "$REGION" \
  --filters "Name=group-name,Values=metricguard-benchmark" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null)

PROFILE_NAME="metricguard-benchmark-role"
PROFILE_ARN=$(aws iam get-instance-profile \
  --instance-profile-name "$PROFILE_NAME" \
  --query 'InstanceProfile.Arn' --output text 2>/dev/null || echo "")

# ── Launch each recovery shard on ON-DEMAND ───────────────────────
declare -a INSTANCE_IDS
declare -a FAILED_RECOVERIES

for SHARD in "${TARGET_SHARDS[@]}"; do
  idx=$(( SHARD - 1 ))
  START_IDX=${SHARD_STARTS[$idx]}
  END_IDX=$(( START_IDX + SHARD_SIZES[$idx] ))
  SHARD_COUNT=${SHARD_SIZES[$idx]}

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Recovering S${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-recovery.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} RECOVERY — Shard S${SHARD} (${SHARD_COUNT} repos) ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Instance: SPOT (recovery from previous failure)"

dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true

curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go

curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

git config --global url."https://x-access-token:\${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
git clone --depth 1 "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git"
cd MetricGuard

python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .

export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript --silent 2>/dev/null || true
npx tsc --project tsconfig.json > /dev/null 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
echo "=== Engine ready: \$(metricguard --version) ==="

SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="${COLLISION_NAMES}"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} (recovery) ==="
for url in "\${SHARD_REPOS[@]}"; do
  name=\$(basename "\$url" .git)
  for collision in \$COLLISION_NAMES; do
    if [ "\$name" = "\$collision" ]; then
      org=\$(echo "\$url" | sed -E "s|.*github\.com/([^/]+)/.*|\1|")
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
chown -R ec2-user:ec2-user /opt/MetricGuard

echo "=== Starting RECOVERY scan for shard S${SHARD} ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 TERM=xterm-256color TZ=Asia/Jerusalem && MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} bash scripts/oss_scan_simple.sh ${WORKERS}"
SCAN_EXIT=\$?

REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(ls \${REPORT_DIR}/mg_*.json 2>/dev/null | wc -l)
if [ "\${REPORT_COUNT}" -eq 0 ]; then
  for candidate in /opt/MetricGuard/Reports/oss_*/; do
    c=\$(ls "\${candidate}"mg_*.json 2>/dev/null | wc -l)
    if [ "\${c}" -gt 0 ]; then
      REPORT_DIR="\${candidate%/}"
      REPORT_COUNT="\${c}"
      break
    fi
  done
fi
echo "=== Reports: \${REPORT_COUNT} in \${REPORT_DIR} ==="
if [ "\${REPORT_COUNT}" -gt 0 ]; then
  aws s3 sync \${REPORT_DIR}/ ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/ --exclude "oss_round*/*" --region ${REGION}
  echo "SHARD_S${SHARD}_RECOVERY_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "SHARD_S${SHARD}_RECOVERY_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /var/log/metricguard-shard-S${SHARD}-recovery.log ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/shard-S${SHARD}-recovery.log --region ${REGION}
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== RECOVERY S${SHARD} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

  # Launch SPOT instance (matches the main launcher)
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-recovery-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=recovery}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID (spot)"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    FAILED_RECOVERIES+=("$SHARD")
  fi

  sleep 2
done

echo ""
echo "================================================================"
echo "  Recovery launched: ${#INSTANCE_IDS[@]} on-demand instance(s)"
[ ${#FAILED_RECOVERIES[@]} -gt 0 ] && echo "  Failed launches: ${FAILED_RECOVERIES[*]}"
echo "================================================================"

ACTUAL_COUNT=${#INSTANCE_IDS[@]}
sleep 10  # give EC2 a moment to assign IPs

for i in $(seq 0 $((ACTUAL_COUNT - 1))); do
  IID="${INSTANCE_IDS[$i]}"
  PUBLIC_IP=$(aws ec2 describe-instances --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' \
    --output text 2>/dev/null || echo "pending")
  TAG=$(aws ec2 describe-instances --region "$REGION" \
    --instance-ids "$IID" \
    --query 'Reservations[0].Instances[0].Tags[?Key==`Name`]|[0].Value' \
    --output text 2>/dev/null || echo "")
  echo "  ${TAG}: ${IID} — ${PUBLIC_IP}"
  echo "    SSH:  ssh -o StrictHostKeyChecking=no -i ~/.ssh/${KEY_NAME}.pem ec2-user@${PUBLIC_IP}"
  echo "    Tail: ssh ... ec2-user@${PUBLIC_IP} 'sudo tail -f /var/log/metricguard-shard-*-recovery.log'"
done

echo ""
echo "Watch for completion:"
echo "  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE | grep RECOVERY"
echo ""
echo "Pull all reports (including recovery):"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}"
echo ""
echo "Terminate (when done — instances also self-terminate):"
echo "  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
