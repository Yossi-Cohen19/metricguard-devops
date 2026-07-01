#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Active Findings Scan (262 repos in repos_with_active_findings/ as of 2026-05-07)
# Sources: repos_with_active_findings/ (all A-Z subdirs)
# Languages: Go, Python, Java, C#, TypeScript, Rust, Elixir, Ruby,
#            Kotlin, Scala, C++, PHP, HCL, YAML, SQL, Shell, Swift...
# Uses c7g.16xlarge (64 vCPU, 128GB RAM) — ARM64 Graviton3
# 28 shards × 64 vCPU = 1,792 vCPU total
# Workers: 62 per shard (64 cores, 2 reserved for OS + SSA engines)
# Shard sizes: 11×10 + 17×9 (= 263 repos across 28 shards, evenly distributed
# by repo count after R908 zero-TP prune; LPT-by-wall-time deferred to next
# round once R908 actual elapsed times are measured for the new corpus)
# Est. wall time: ~2-4hr (mix of small exporters + huge monorepos)
# Disk: 400GB gp3 (large repos + clone + scan artifacts)
# Usage: bash scripts/ec2/open_ec2_active_findings_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=28  # 28 shards × 64 vCPU = 1,792 vCPU
WORKERS=62                     # 64 cores, 62 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
# R934 Sprint 6 v8 — round name is MANDATORY. The previous silent default
# `round72` caused repeated orphaned-instance incidents: a bare launch
# (no $1, no MG_SCAN_ROUND) named every shard `metricguard-round72-active-S*`,
# and when a shard hung past `shutdown -h now` it bled spot money for days
# under that placeholder name. Fail fast instead of defaulting.
ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent 'round72' default)." >&2
  echo "  Pass as positional arg OR set MG_SCAN_ROUND, e.g.:" >&2
  echo "    bash $0 round947-r934-sprint6-v8-baseline-\$(date +%Y%m%d-%H%M)" >&2
  echo "    MG_SCAN_ROUND=round947-... bash $0 round947-..." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-main}"   # override with MG_SCAN_BRANCH=<branch-name> for non-main scans (e.g., r914-fix verification)
SCAN_TIMEOUT=14400             # R910 Fix 15: 4 hours/repo. Pre-R910 we hit 7200 on 5 short shards (S2/S3/S6/S7/S16) covering ~26 repos — aspnetcore, elasticsearch, grafana, ToolJet, ray, tensorflow, vllm and others.
DISK_SIZE=400                  # 400GB — large repos + clone depth
# R934 Sprint 6 v8 — boot-time hard-deadline watchdog. The ONLY auto-
# terminate path is the UserData reaching `shutdown -h now` at the end;
# a hung scan never gets there and the spot instance runs forever. This
# is a kernel-level `shutdown -h +N` armed at BOOT (before the scan), so
# the instance self-terminates no matter what wedges. 8h >> the ~2-4h
# expected shard wall (62-way parallel, 4h/repo cap) but << the 29-40h
# orphan range observed for round72. Override with MG_INSTANCE_MAX_MINUTES.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-480}"   # 480 min = 8h hard cap

# R934 Sprint 6 v8 Phase 2.5 — normalized-baseline gate. When
# MG_V8_DEMOTION_LOGIC=0 is set in the launcher env, every shard runs the
# scan with the Phase 5-8 v8 demotion paths gated OFF (the scanner still
# emits the v8 per-slot label_name + peer_labels shape, but classification
# stays at v7-final). This produces the "v8-emission shape, v7
# classification" baseline that scripts/audit/v8_yield_arithmetic.py diffs
# the post-v8 final scan against. Unset (default) => byte-identical
# production behaviour (the env prefix below is empty and the scan line is
# unchanged). NEVER set =0 for a scoring run — only for the baseline round.
V8_DEMOTION_LOGIC="${MG_V8_DEMOTION_LOGIC:-}"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  V8_ENV_PREFIX="MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC} "
else
  V8_ENV_PREFIX=""
fi

# R934 Sprint 6 v8 Risk-1 mitigation (Codex 2026-06-08 plan PASS-WITH-RISK):
# the cluster-demote sidecar is gated by ``MG_R934_SIDECAR_AUDIT_MODE``.
# Internal MetricGuard EC2 audit runs SET this to ``1`` so the sidecar
# loads + the cluster gate fires.  Customer scans / launches without this
# var pinned default to OFF (sidecar returns empty frozenset).  This
# protects future customer repos from accidental file_path_shape overmatch
# on audited cluster_keys.  See Reports/audits/wave900_active_findings/
# r934/sprint6_v8/_hybrid_architecture_plan.md §6.5 Risk-1.
R934_SIDECAR_AUDIT_MODE="${MG_R934_SIDECAR_AUDIT_MODE:-}"
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  R934_ENV_PREFIX="MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE} "
else
  R934_ENV_PREFIX=""
fi

# ──────────────────────────────────────────────────────────────────
# 262 repos — all repos with confirmed active findings (post-R908: 47 zero-TP repos removed 2026-05-07)
# LPT-balanced by measured wall-time (round922; r921/r920 fallback for ML repos).
# Repacked 2026-05-23: projected makespan ~21.7m/shard (was 49.8m). See _shard_balance note.
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── S1 (8) — ANCHOR: gitlabhq (~1303s / 21.7m) ──
  "https://github.com/gitlabhq/gitlabhq.git"
  "https://github.com/aptos-labs/aptos-core.git"
  "https://github.com/external-secrets/external-secrets.git"
  "https://github.com/kubernetes-sigs/aws-load-balancer-controller.git"
  "https://github.com/micrometer-metrics/micrometer.git"
  "https://github.com/prometheus/alertmanager.git"
  "https://github.com/tsenart/vegeta.git"
  "https://github.com/sanic-org/sanic.git"
  # ── S2 (10) — ANCHOR: datadog-agent (~1303s / 21.7m) ──
  "https://github.com/DataDog/datadog-agent.git"
  "https://github.com/unkeyed/unkey.git"
  "https://github.com/grafana/mimir.git"
  "https://github.com/Stirling-Tools/Stirling-PDF.git"
  "https://github.com/grafana/tempo.git"
  "https://github.com/crowdsecurity/crowdsec.git"
  "https://github.com/tikv/tikv.git"
  "https://github.com/rancher/fleet.git"
  "https://github.com/aws-observability/observability-best-practices.git"
  "https://github.com/supabase/supavisor.git"
  # ── S3 (10) — ANCHOR: hive (~1303s / 21.7m) ──
  "https://github.com/apache/hive.git"
  "https://github.com/apache/beam.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/open-feature/flagd.git"
  "https://github.com/ray-project/ray.git"
  "https://github.com/etcd-io/etcd.git"
  "https://github.com/kedacore/keda.git"
  "https://github.com/syncthing/syncthing.git"
  "https://github.com/grafana/synthetic-monitoring-agent.git"
  "https://github.com/micronaut-projects/micronaut-micrometer.git"
  # ── S4 (9) — ANCHOR: quarkus (~1302s / 21.7m) ──
  "https://github.com/quarkusio/quarkus.git"
  "https://github.com/hatchet-dev/hatchet.git"
  "https://github.com/hashicorp/consul.git"
  "https://github.com/apache/samza.git"
  "https://github.com/elastic/cloud-on-k8s.git"
  "https://github.com/cilium/tetragon.git"
  "https://github.com/ansible/awx.git"
  "https://github.com/emissary-ingress/emissary.git"
  "https://github.com/danielqsj/kafka_exporter.git"
  # ── S5 (9) — ANCHOR: posthog (~1302s / 21.7m) ──
  "https://github.com/PostHog/posthog.git"
  "https://github.com/apache/kafka.git"
  "https://github.com/netdata/netdata.git"
  "https://github.com/ory/oathkeeper.git"
  "https://github.com/vllm-project/vllm.git"
  "https://github.com/open-telemetry/opentelemetry-operator.git"
  "https://github.com/centrifugal/centrifugo.git"
  "https://github.com/DataDog/integrations-core.git"
  "https://github.com/hummingbird-project/hummingbird.git"
  # ── S6 (10) — ANCHOR: yugabyte-db (~1302s / 21.7m) ──
  "https://github.com/yugabyte/yugabyte-db.git"
  "https://github.com/SonarSource/sonarqube.git"
  "https://github.com/apache/cassandra.git"
  "https://github.com/m3db/m3.git"
  "https://github.com/MaterializeInc/materialize.git"
  "https://github.com/hyperledger/fabric.git"
  "https://github.com/FerretDB/FerretDB.git"
  "https://github.com/dropwizard/dropwizard.git"
  "https://github.com/OpenFeign/feign.git"
  "https://github.com/microsoft/promptflow.git"
  # ── S7 (10) — ANCHOR: backstage (~1302s / 21.7m) ──
  "https://github.com/backstage/backstage.git"
  "https://github.com/kubernetes/autoscaler.git"
  "https://github.com/apache/ozone.git"
  "https://github.com/projectcalico/calico.git"
  "https://github.com/distribution/distribution.git"
  "https://github.com/kubernetes/apiserver.git"
  "https://github.com/Azure/prometheus-collector.git"
  "https://github.com/planetscale/vitess-operator.git"
  "https://github.com/great-expectations/great_expectations.git"
  "https://github.com/prometheus-community/elasticsearch_exporter.git"
  # ── S8 (10) — ANCHOR: tensorflow (~1302s / 21.7m) ──
  "https://github.com/tensorflow/tensorflow.git"
  "https://github.com/Unleash/unleash.git"
  "https://github.com/apache/hudi.git"
  "https://github.com/cosmos/cosmos-sdk.git"
  "https://github.com/hazelcast/hazelcast-jet.git"
  "https://github.com/minio/minio.git"
  "https://github.com/cert-manager/cert-manager.git"
  "https://github.com/sofastack/sofa-rpc.git"
  "https://github.com/prometheus/node_exporter.git"
  "https://github.com/hashicorp/serf.git"
  # ── S9 (10) — ANCHOR: ToolJet (~1302s / 21.7m) ──
  "https://github.com/ToolJet/ToolJet.git"
  "https://github.com/dotnet/maui.git"
  "https://github.com/NuGet/NuGetGallery.git"
  "https://github.com/percona/pmm.git"
  "https://github.com/determined-ai/determined.git"
  "https://github.com/influxdata/flux.git"
  "https://github.com/codenotary/immudb.git"
  "https://github.com/artilleryio/artillery.git"
  "https://github.com/grafana/beyla.git"
  "https://github.com/aws-observability/aws-otel-collector.git"
  # ── S10 (10) — ANCHOR: n8n (~1301s / 21.7m) ──
  "https://github.com/n8n-io/n8n.git"
  "https://github.com/DataDog/dd-trace-java.git"
  "https://github.com/oracle/helidon.git"
  "https://github.com/apache/pulsar.git"
  "https://github.com/envoyproxy/gateway.git"
  "https://github.com/tikv/pd.git"
  "https://github.com/kubecost/opencost.git"
  "https://github.com/kube-logging/logging-operator.git"
  "https://github.com/timescale/promscale.git"
  "https://github.com/prometheus/mysqld_exporter.git"
  # ── S11 (10) — ANCHOR: cockroach (~1301s / 21.7m) ──
  "https://github.com/cockroachdb/cockroach.git"
  "https://github.com/hashicorp/vault.git"
  "https://github.com/hashicorp/nomad.git"
  "https://github.com/openrewrite/rewrite.git"
  "https://github.com/redpanda-data/connect.git"
  "https://github.com/jenkinsci/prometheus-plugin.git"
  "https://github.com/Netflix/genie.git"
  "https://github.com/argoproj/argo-rollouts.git"
  "https://github.com/supabase/realtime.git"
  "https://github.com/oliver006/redis_exporter.git"
  # ── S12 (9) — ANCHOR: kubernetes (~1300s / 21.7m) ──
  "https://github.com/kubernetes/kubernetes.git"
  "https://github.com/apache/shardingsphere.git"
  "https://github.com/microsoft/semantic-kernel.git"
  "https://github.com/electric-sql/electric.git"
  "https://github.com/chaos-mesh/chaos-mesh.git"
  "https://github.com/cloudnative-pg/cloudnative-pg.git"
  "https://github.com/dragonflyoss/Dragonfly2.git"
  "https://github.com/Permify/permify.git"
  "https://github.com/getsentry/snuba.git"
  # ── S13 (9) — ANCHOR: grafana (~1299s / 21.6m) ──
  "https://github.com/grafana/grafana.git"
  "https://github.com/pingcap/tidb.git"
  "https://github.com/grafana/alloy.git"
  "https://github.com/goharbor/harbor.git"
  "https://github.com/Quartznet/quartznet.git"
  "https://github.com/linkerd/linkerd2.git"
  "https://github.com/influxdata/community-templates.git"
  "https://github.com/cloudflare/cloudflared.git"
  "https://github.com/devstream-io/devstream.git"
  # ── S14 (10) — ANCHOR: flink (~1299s / 21.6m) ──
  "https://github.com/apache/flink.git"
  "https://github.com/spring-projects/spring-boot.git"
  "https://github.com/grafana/loki.git"
  "https://github.com/wundergraph/cosmo.git"
  "https://github.com/pomerium/pomerium.git"
  "https://github.com/DataDog/datadog-operator.git"
  "https://github.com/volcano-sh/volcano.git"
  "https://github.com/kubernetes-sigs/external-dns.git"
  "https://github.com/dropwizard/metrics.git"
  "https://github.com/vapor/queues.git"
  # ── S15 (10) — ANCHOR: Rocket.Chat (~1299s / 21.6m) ──
  "https://github.com/RocketChat/Rocket.Chat.git"
  "https://github.com/mattermost/mattermost.git"
  "https://github.com/apache/pinot.git"
  "https://github.com/tailscale/tailscale.git"
  "https://github.com/argoproj/argo-cd.git"
  "https://github.com/BerriAI/litellm.git"
  "https://github.com/strimzi/strimzi-kafka-operator.git"
  "https://github.com/uptrace/uptrace.git"
  "https://github.com/Netflix/zuul.git"
  "https://github.com/robusta-dev/robusta.git"
  # ── S16 (10) — ANCHOR: infisical (~1299s / 21.6m) ──
  "https://github.com/Infisical/infisical.git"
  "https://github.com/mage-ai/mage-ai.git"
  "https://github.com/dotnet/aspire.git"
  "https://github.com/openobserve/openobserve.git"
  "https://github.com/apache/rocketmq.git"
  "https://github.com/apache/camel-k.git"
  "https://github.com/kserve/kserve.git"
  "https://github.com/open-telemetry/opentelemetry-dotnet.git"
  "https://github.com/open-telemetry/opentelemetry-demo.git"
  "https://github.com/prometheus-community/postgres_exporter.git"
  # ── S17 (8) — ANCHOR: runtime (~1298s / 21.6m) ──
  "https://github.com/dotnet/runtime.git"
  "https://github.com/seata/seata.git"
  "https://github.com/containerd/containerd.git"
  "https://github.com/apache/dubbo-go.git"
  "https://github.com/SeldonIO/seldon-core.git"
  "https://github.com/atlassian/gostatsd.git"
  "https://github.com/mysql-net/MySqlConnector.git"
  "https://github.com/grafana/jsonnet-libs.git"
  # ── S18 (8) — ANCHOR: elasticsearch (~1298s / 21.6m) ──
  "https://github.com/elastic/elasticsearch.git"
  "https://github.com/redwoodjs/redwood.git"
  "https://github.com/spring-projects/spring-batch.git"
  "https://github.com/kubernetes-sigs/cluster-api.git"
  "https://github.com/zalando/skipper.git"
  "https://github.com/caddyserver/caddy.git"
  "https://github.com/envoyproxy/ratelimit.git"
  "https://github.com/cilium/hubble.git"
  # ── S19 (10) — ANCHOR: appsmith (~1298s / 21.6m) ──
  "https://github.com/appsmithorg/appsmith.git"
  "https://github.com/coder/coder.git"
  "https://github.com/eclipse/ditto.git"
  "https://github.com/concourse/concourse.git"
  "https://github.com/grafana/agent.git"
  "https://github.com/open-telemetry/opentelemetry-collector.git"
  "https://github.com/AppMetrics/AppMetrics.git"
  "https://github.com/marqo-ai/marqo.git"
  "https://github.com/skypilot-org/skypilot.git"
  "https://github.com/DataDog/datadogpy.git"
  # ── S20 (10) — ANCHOR: nifi (~1298s / 21.6m) ──
  "https://github.com/apache/nifi.git"
  "https://github.com/openhab/openhab-core.git"
  "https://github.com/risingwavelabs/risingwave.git"
  "https://github.com/trufflesecurity/trufflehog.git"
  "https://github.com/knative/eventing.git"
  "https://github.com/prometheus/prometheus.git"
  "https://github.com/temporalio/sdk-java.git"
  "https://github.com/crossplane/crossplane.git"
  "https://github.com/http4s/http4s.git"
  "https://github.com/prometheus/statsd_exporter.git"
  # ── S21 (9) — ANCHOR: hadoop (~1297s / 21.6m) ──
  "https://github.com/apache/hadoop.git"
  "https://github.com/MassTransit/MassTransit.git"
  "https://github.com/apache/dubbo.git"
  "https://github.com/Arize-ai/phoenix.git"
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"
  "https://github.com/rclone/rclone.git"
  "https://github.com/influxdata/kapacitor.git"
  "https://github.com/readysettech/readyset.git"
  "https://github.com/go-micro/go-micro.git"
  # ── S22 (10) — ANCHOR: teleport (~1297s / 21.6m) ──
  "https://github.com/gravitational/teleport.git"
  "https://github.com/TryGhost/Ghost.git"
  "https://github.com/signoz/signoz.git"
  "https://github.com/dotnet/orleans.git"
  "https://github.com/netbirdio/netbird.git"
  "https://github.com/newrelic/go-agent.git"
  "https://github.com/VictoriaMetrics/operator.git"
  "https://github.com/App-vNext/Polly.git"
  "https://github.com/kubernetes-sigs/prometheus-adapter.git"
  "https://github.com/bitnami/charts.git"
  # ── S23 (10) — ANCHOR: opentelemetry-collector-contrib (~1297s / 21.6m) ──
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"
  "https://github.com/apache/geode.git"
  "https://github.com/vitessio/vitess.git"
  "https://github.com/kyverno/kyverno.git"
  "https://github.com/istio/istio.git"
  "https://github.com/thanos-io/thanos.git"
  "https://github.com/paritytech/polkadot.git"
  "https://github.com/grafana/faro-web-sdk.git"
  "https://github.com/Shopify/sarama.git"
  "https://github.com/elastic/apm-agent-python.git"
  # ── S24 (8) — ANCHOR: camunda (~1296s / 21.6m) ──
  "https://github.com/camunda/camunda.git"
  "https://github.com/weaviate/weaviate.git"
  "https://github.com/line/armeria.git"
  "https://github.com/hyperf/hyperf.git"
  "https://github.com/Azure/azure-functions-host.git"
  "https://github.com/sensu/sensu-go.git"
  "https://github.com/Cysharp/MagicOnion.git"
  "https://github.com/hashicorp/nomad-autoscaler.git"
  # ── S25 (9) — ANCHOR: nacos (~1296s / 21.6m) ──
  "https://github.com/alibaba/nacos.git"
  "https://github.com/infinispan/infinispan.git"
  "https://github.com/EventStore/EventStore.git"
  "https://github.com/pixie-io/pixie.git"
  "https://github.com/kubeflow/pipelines.git"
  "https://github.com/cortexproject/cortex.git"
  "https://github.com/prometheus-operator/prometheus-operator.git"
  "https://github.com/grafana/grafana-operator.git"
  "https://github.com/meilisearch/meilisearch.git"
  # ── S26 (9) — ANCHOR: sentry (~1296s / 21.6m) ──
  "https://github.com/getsentry/sentry.git"
  "https://github.com/StarRocks/starrocks.git"
  "https://github.com/rancher/rancher.git"
  "https://github.com/apache/iceberg.git"
  "https://github.com/traefik/traefik.git"
  "https://github.com/apache/airflow.git"
  "https://github.com/Netflix/mantis.git"
  "https://github.com/kubernetes/ingress-nginx.git"
  "https://github.com/open-telemetry/opentelemetry-go-contrib.git"
  # ── S27 (9) — ANCHOR: aspnetcore (~1296s / 21.6m) ──
  "https://github.com/dotnet/aspnetcore.git"
  "https://github.com/keycloak/keycloak.git"
  "https://github.com/paritytech/polkadot-sdk.git"
  "https://github.com/JasperFx/marten.git"
  "https://github.com/pyroscope-io/pyroscope.git"
  "https://github.com/kata-containers/kata-containers.git"
  "https://github.com/openyurtio/openyurt.git"
  "https://github.com/zalando/nakadi.git"
  "https://github.com/nerves-hub/nerves_hub_web.git"
  # ── S28 (8) — ANCHOR: camel (~1295s / 21.6m) ──
  "https://github.com/apache/camel.git"
  "https://github.com/cilium/cilium.git"
  "https://github.com/milvus-io/milvus.git"
  "https://github.com/metallb/metallb.git"
  "https://github.com/liqotech/liqo.git"
  "https://github.com/vectordotdev/vector.git"
  "https://github.com/getredash/redash.git"
  "https://github.com/falcosecurity/falcosidekick.git"
)

# Only one confirmed basename collision across this repo set
COLLISION_NAMES="flux queues operator agent charts connect"

TOTAL_REPOS=${#REPOS[@]}
# Shard sizes regenerated by LPT repack 2026-05-23 (measured round922 times).
SHARD_SIZES=(8 10 10 9 9 10 10 10 10 10 10 9 9 10 10 10 8 8 10 10 9 10 10 8 9 9 9 8)
SHARD_STARTS=(0 8 18 28 37 46 56 66 76 86 96 106 115 124 134 144 154 162 170 180 190 199 209 219 227 236 245 254)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard Active Findings Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (2hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~2-4hr"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  echo "  MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC}  *** BASELINE GATE — NOT a scoring run ***"
fi
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  echo "  MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE}  *** R934 Sprint 6 v8 cluster-demote sidecar ENABLED (audit mode) ***"
fi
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

  SHARD_REPO_LIST=""
  for i in $(seq $START_IDX $((END_IDX - 1))); do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
  done

  echo "Shard S${SHARD}: repos ${START_IDX}-$((END_IDX - 1)) (${SHARD_COUNT} repos)"

  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-active.log 2>&1
set -x

# ── Boot-time hard-deadline watchdog (R934 Sprint 6 v8) ────────────────
# Armed BEFORE anything else so a hung scan can never outlive it. The
# normal teardown is `shutdown -h now` at the end of this script; this is
# the backstop for when the scan wedges and never reaches it. Kernel-level
# delayed halt + a belt-and-suspenders background killer. With
# --instance-initiated-shutdown-behavior=terminate the halt => terminate.
shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

echo "=== MetricGuard ${ROUND} — Active Findings Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "=== Watchdog armed: hard ${INSTANCE_MAX_MINUTES}m deadline ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"

# Install deps (AL2023 ARM64)
dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true
echo "=== dnf/yum install done ==="

# Install Go 1.26.1
curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
echo "Go: \$(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard
# D3.9: disable shell tracing around the token fetch + clone so the GitHub
# token never lands in the shard log / CloudWatch. The token is passed to the
# private clone via a one-shot http.extraheader (NOT embedded in the URL and
# NOT written to a persistent global insteadOf), and is unset immediately after.
REGION="us-east-1"
set +x  # stop tracing — secret region
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
# SHA-or-branch clone, per round937 launcher post-mortem:
# ``git clone --depth 1 --branch <ref>`` only accepts BRANCH/TAG names,
# not arbitrary SHAs.  Round937 failed when MG_SCAN_BRANCH=d4e82ec68 was
# passed: clone errored "fatal: Remote branch d4e82ec68 not found in
# upstream origin", the script CONTINUED, ``cd MetricGuard`` silently
# failed, and the venv was created at ``/opt/.venv`` instead of
# ``/opt/MetricGuard/.venv`` — every shard failed with exit=1.
#
# Fix: probe the ref shape and branch the clone strategy.  A 7-40 char
# hex string is treated as a SHA (fetch + checkout); anything else is a
# branch/tag and uses the original shallow --branch path.  Both paths
# fail-fast on missing MetricGuard directory afterwards so a regression
# surfaces immediately instead of cascading.
if [[ "${BRANCH}" =~ ^[a-f0-9]{7,40}$ ]]; then
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a SHA — clone main + checkout ==="
  git clone \\
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
  git checkout "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
  HEAD_SHA=\$(git rev-parse HEAD)
  echo "=== MetricGuard HEAD at \${HEAD_SHA} (pinned to ${BRANCH}) ==="
else
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a branch/tag — shallow clone --branch ==="
  git clone --depth 1 --branch ${BRANCH} \\
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed for branch ${BRANCH}"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
fi
unset GH_TOKEN GH_AUTH
set -x  # resume tracing — secret no longer in scope

# Defensive guard: we MUST be in /opt/MetricGuard at this point so that
# the venv lands at /opt/MetricGuard/.venv (matched at scan time by the
# ``cd /opt/MetricGuard && source .venv/bin/activate`` step below).
[ "\$(pwd)" = "/opt/MetricGuard" ] || { echo "ERROR: expected CWD=/opt/MetricGuard, got \$(pwd) — venv path will be wrong"; exit 1; }

# Python venv + install
python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .
echo "=== pip install done ==="

# Build Go SSA binary for Linux ARM64
export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

# Build TS SSA engine
cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm install typescript --silent 2>/dev/null || echo "WARN: npm install failed"
npx tsc --project tsconfig.json > /dev/null 2>&1 || echo "WARN: TS SSA build failed"
cd /opt/MetricGuard

# Build Java SSA engine
export JAVA_HOME=/usr/lib/jvm/java-21-amazon-corretto.aarch64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/java
mvn clean package -q 2>&1 && cp target/mg-java-ssa-1.0.0.jar mg-java-ssa.jar || echo "WARN: Java SSA build failed"
cd /opt/MetricGuard

# Build C# SSA engine for Linux ARM64
cd /opt/MetricGuard/metricguard/scanners/deep_scan/csharp
dotnet publish -c Release --self-contained -r linux-arm64 \
  -p:PublishSingleFile=true -p:PublishReadyToRun=false \
  -o /tmp/mg-cs-ssa-publish 2>&1 && cp /tmp/mg-cs-ssa-publish/mg-cs-ssa . || echo "WARN: C# SSA build failed"
cd /opt/MetricGuard

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
# R918 FIX #20: auto-resolve Maven deps for Java SSA on EC2. Pre-R918 the
# round917+918 corpus had 8 Java repos (strimzi-kafka-operator, dubbo,
# risingwave/java×3, yugabyte-db×2, vitess/java) emit a warning
# "pom.xml present without target/dependency/ — set MG_JAVA_AUTO_RESOLVE_DEPS=1"
# and skip SSA entirely on those modules. EC2 has Maven installed (line above)
# and unlimited build time, so the recall trade is worth the few-minute
# ``mvn dependency:copy-dependencies`` step.
export MG_JAVA_AUTO_RESOLVE_DEPS=1
echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="flux queues operator agent charts connect"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
# R934 Sprint 1 Lane G — capture per-shard repo HEAD SHAs into
# repo_shas.json so round94X+ scorecards / ledger xrefs can bind to
# the exact commit each repo was scanned at.  Eliminates the
# snippet-match fallback the ledger sync had to use for round941+.
SHAS_FILE=/tmp/repo_shas.json
echo "{" > "\$SHAS_FILE"
shas_first=1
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
  else
    echo "[CLONE] \$name ..."
    git clone --depth 1 "\$url" "\$dest" || echo "[FAIL] \$name — clone failed"
  fi
  # Record the HEAD SHA whether the clone was new or pre-existing.
  if [ -d "\$dest/.git" ]; then
    sha=\$(git -C "\$dest" rev-parse HEAD 2>/dev/null || echo "unknown")
    if [ "\$shas_first" -eq 1 ]; then
      shas_first=0
    else
      echo "," >> "\$SHAS_FILE"
    fi
    printf '  "%s": "%s"' "\$name" "\$sha" >> "\$SHAS_FILE"
  fi
done
echo "" >> "\$SHAS_FILE"
echo "}" >> "\$SHAS_FILE"
echo "=== Repos cloned: \$(ls -d \$REPOS_DIR/*/ 2>/dev/null | wc -l), SHAs captured ==="
chown -R ec2-user:ec2-user /opt/MetricGuard

# ── Run scan ───────────────────────────────────────────────────────
echo "=== Starting Active Findings shard S${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 FORCE_TERMINAL=1 TERM=xterm-256color TZ=Asia/Jerusalem MG_JAVA_AUTO_RESOLVE_DEPS=1 MG_JAVA_MAVEN_TIMEOUT=2400 && ${V8_ENV_PREFIX}${R934_ENV_PREFIX}MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -qfc 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
echo "=== Scan exit: \${SCAN_EXIT} ==="

# ── Upload results ─────────────────────────────────────────────────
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
  echo "SHARD_S${SHARD}_COMPLETE reports=\${REPORT_COUNT} commit=${GIT_COMMIT}" > /tmp/shard_done
else
  echo "SHARD_S${SHARD}_FAILED reports=0 exit=\${SCAN_EXIT} commit=${GIT_COMMIT}" > /tmp/shard_done
fi
aws s3 cp /var/log/metricguard-shard-S${SHARD}-active.log ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/shard-S${SHARD}.log --region ${REGION}
# R934 Sprint 1 Lane G — sync per-shard repo HEAD SHAs sidecar.
if [ -f /tmp/repo_shas.json ]; then
  aws s3 cp /tmp/repo_shas.json ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/repo_shas.json --region ${REGION}
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== Active Findings Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-active-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=active}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    FAILED_SHARDS+=("$SHARD")
  fi

  sleep 2  # stagger to avoid clone storms
done

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "All ${NUM_SHARDS} Active Findings instances launched. Waiting for IPs..."
sleep 15

# Sidecar for .vscode/tasks.json — lets the "Tail All Shards" task resolve IPs by tag.
mkdir -p "${HOME}/.metricguard"
cat > "${HOME}/.metricguard/current_scan" <<SIDECAR_EOF
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=${NUM_SHARDS}
SIDECAR_EOF
echo "Wrote ${HOME}/.metricguard/current_scan (used by .vscode/tasks.json — Tail All Shards)"

HOURLY=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60" | bc))
TOTAL=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60 * 3.5" | bc))
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Active Findings (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | ${INSTANCE_TYPE} (64 vCPU, 128GB ARM64)"
echo "  Cost: ~\$0.60/hr × ${NUM_SHARDS} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (3.5hr est.)"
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
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log"
done

echo ""
echo "Tail logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log\""
done

echo ""
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Pull reports (JSON + executive .md + logs):"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --exclude '*_executive.md' --region ${REGION}   # JSON + logs only"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}                              # everything incl. executive reports"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
