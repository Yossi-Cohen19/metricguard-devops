#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Active Findings Scan (CANONICAL, active corpus: 440 repos)
# Source: repos_with_active_findings/ — the consolidated full active-findings
#   corpus (formerly the r953 + r954_part2 + r955_part3 subset trees, merged
#   2026-06-17 per CLAUDE.md § Source-binding). Dedup by repo name.
#
# 2026-06-20: promoted to the canonical name `open_ec2_active_findings_scan.sh`.
# The previous 263-repo subset launcher (pre-r953 corpus) is archived at
#   scripts/ec2/archive/open_ec2_active_findings_scan_263repo_legacy.sh
# Use THIS script for any full active-findings corpus scan / canary.
#
# Languages: Go, Python, Java, C#, TypeScript, Rust, Elixir, Ruby,
#            Kotlin, Scala, C++, PHP, HCL, YAML, SQL, Shell, Swift...
# Uses c7g.8xlarge (32 vCPU, 64GB RAM) — ARM64 Graviton3.
# 40 shards × 32 vCPU = 1,280 vCPU total (fits the 2,600-vCPU spot quota).
# Workers: 30 per shard (32 cores, 2 reserved for OS + SSA engines).
# Sharding: LPT (longest-processing-time) bin-packing by MEASURED per-repo
#   EC2 scan wall time (REPO_WEIGHTS_SEC, per-repo max of round1036-attempt5
#   and round1036-attempt6 — measured on c7g.16xlarge @ 62 workers; on the
#   32-vCPU/30-worker shape the ABSOLUTE seconds are underestimates, but LPT
#   is scale-invariant to the roughly-uniform slowdown, so the relative pack
#   stays valid — printed makespan/ETA figures should be read as ~1.5-2x).
#   Repos scan SEQUENTIALLY within a shard, so a
#   shard's wall == sum of its repos' scan times; LPT assigns each repo
#   (heaviest first) to the currently-lightest shard. Deterministic (stable
#   sort + lowest-index tie-break) so an MG_ONLY_SHARDS rescue relaunch
#   reproduces the identical shard composition. NUM_SHARDS stays a one-line
#   knob — LPT re-packs for any count.
#
# WHY 40 × c7g.8xlarge (RULED, Yossi 2026-08-04, round1044+; supersedes the
#   2026-07-29 "28 stays" ruling which bound the 16xlarge shape): cheaper
#   spot fleet — 40 × 8xlarge costs ~29% less per hour than 28 × 16xlarge
#   while keeping MORE shards for repository isolation / failure blast
#   radius. The unsplittable dotnet/runtime floor (3,192s @ 62 workers,
#   likely ~1.5-2x on 30 workers) still dominates the makespan, so extra
#   shards cost idle time, not wall time. The aggregators/monitors are
#   shard-count-agnostic (per-shard exact `_DONE` keys; census tools glob
#   shard dirs) — the only shard-count authority is NUM_SHARDS here; keep
#   monitoring expectations in sync with it (40 `_DONE` markers expected).
#   The MG_PRINT_SPLIT "fewer shards would be cheaper" WARN remains expected
#   and is NOT a defect.
#   Preview the plan WITHOUT launching (prints the floor + spread):
#   MG_PRINT_SPLIT=1 bash scripts/ec2/open_ec2_active_findings_scan.sh <round>
#   Required before a fleet launch: render and size every shard without AWS:
#   MG_VALIDATE_USER_DATA_ONLY=1 MG_SCAN_BRANCH=<full-sha> \
#     bash scripts/ec2/open_ec2_active_findings_scan.sh <fresh-round>
#   Add MG_USER_DATA_REPORT=/tmp/user-data.tsv for a machine-readable table.
# Est. scan wall: ~1.3-1.8h (dotnet/runtime floor @ 30 workers) plus
#   clone/build/bootstrap time.
# Disk: 400GB gp3 (large repos + clone + scan artifacts).
# Usage: bash scripts/ec2/open_ec2_active_findings_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

if [ "$#" -gt 1 ]; then
  echo "ERROR: launcher accepts exactly one optional round argument." >&2
  exit 2
fi

# Customer-shape overrides (round-1012c): MG_INSTANCE_TYPE + MG_WORKERS let a
# leg run on customer-sized hardware (e.g. c7g.2xlarge @ 6 workers ≈ a beefy
# CI runner) to measure customer-perceived scan wall. Defaults unchanged.
INSTANCE_TYPE="${MG_INSTANCE_TYPE:-c7g.8xlarge}"   # 32 vCPU, 64GB RAM, ARM64 Graviton3 (Yossi 2026-08-04: cheaper spot)
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=40
WORKERS="${MG_WORKERS:-30}"   # 32 vCPU - 2 reserved for OS + SSA engines
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
S3_BUCKET_NAME="${S3_BUCKET#s3://}"
# Round name is MANDATORY. The previous silent default `round72` caused
# repeated orphaned-instance incidents: a bare launch named every shard
# `metricguard-round72-active-S*`, and when a shard hung past
# `shutdown -h now` it bled spot money for days under that placeholder name.
# Fail fast instead of defaulting.
ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent 'round72' default)." >&2
  echo "  Pass as positional arg OR set MG_SCAN_ROUND, e.g.:" >&2
  echo "    bash $0 round953-combined-r953-r954-r955-\$(date +%Y%m%d-%H%M)" >&2
  echo "    MG_SCAN_ROUND=round953-... bash $0 round953-..." >&2
  exit 2
fi
if ! [[ "${ROUND}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: round name contains unsupported characters." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-}"
if ! [[ "${BRANCH}" =~ ^[0-9a-fA-F]{40}$ ]]; then
  echo "ERROR: MG_SCAN_BRANCH must be a full 40-hex commit SHA." >&2
  exit 2
fi
# Normalize once so local validation, remote checkout, S3 markers, and EC2 tags
# all carry one exact engine identity.
BRANCH="$(printf '%s' "${BRANCH}" | tr 'A-F' 'a-f')"
# D20 opt-in warm-~/.m2 lane; empty (default) disables it. Default-init is
# load-bearing under `set -u`: a bare ${MG_M2_S3_CACHE} inside the unquoted
# user-data heredoc would abort the heredoc CAPTURE and silently launch
# every shard with EMPTY user-data (adversarial-review BLOCKER, lane-5).
MG_M2_S3_CACHE="${MG_M2_S3_CACHE:-}"
# Per-repo scan timeout (4h). Pre-R910 we hit 7200 on shards covering huge
# monorepos (aspnetcore, elasticsearch, grafana, ToolJet, ray, tensorflow,
# vllm, …); the combined corpus pulls in even more (apache/spark, dotnet/
# runtime, kubernetes/kubernetes, polkadot-sdk, etc.) so the 4h cap stays.
SCAN_TIMEOUT=14400
DISK_SIZE=400
# Boot-time hard-deadline watchdog. The ONLY auto-terminate path is the
# UserData reaching `shutdown -h now` at the end; a hung scan never gets
# there and the spot instance runs forever. Kernel-level `shutdown -h +N`
# armed at BOOT (before the scan), so the instance self-terminates no
# matter what wedges. 10h >> the ~3-6h expected shard wall (62-way
# parallel, 4h/repo cap) but still bounded vs the 29-40h orphan range
# observed for round72. Override with MG_INSTANCE_MAX_MINUTES.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-600}"
if ! [[ "$INSTANCE_MAX_MINUTES" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: MG_INSTANCE_MAX_MINUTES must be a positive decimal integer." >&2
  exit 2
fi
# Emit per-phase scanner timing by default for EC2 corpus rounds. Override with
# MG_SCAN_PHASE_TIMING=0 only for intentionally quiet runs.
SCAN_PHASE_TIMING="${MG_SCAN_PHASE_TIMING:-1}"
# The scanner auto-tunes TS project fanout from process-visible CPU and memory,
# so corpus hosts and customer machines use the same bounded policy. This is an
# optional explicit override for controlled experiments and emergency rollback.
TS_SSA_PROJECT_PARALLEL="${MG_TS_SSA_PROJECT_PARALLEL:-}"
if [ -n "$TS_SSA_PROJECT_PARALLEL" ] && ! [[ "$TS_SSA_PROJECT_PARALLEL" =~ ^[1-9][0-9]*$ ]]; then
  echo "ERROR: MG_TS_SSA_PROJECT_PARALLEL must be empty or a positive decimal integer." >&2
  exit 2
fi
# Render and byte-check every shard payload without creating instances. EC2
# rejects user data above 16 KiB; use this preflight whenever bootstrap content
# changes so a launch cannot fail shard-by-shard after capacity is requested.
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi
USER_DATA_REPORT="${MG_USER_DATA_REPORT:-}"
if [ -n "$USER_DATA_REPORT" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_USER_DATA_REPORT requires MG_VALIDATE_USER_DATA_ONLY=1." >&2
  exit 2
fi
USER_DATA_LIMIT_BYTES=16384
USER_DATA_WARNING_PERCENT=90
# Ceiling of limit * 90%, so the warning starts at the first integer byte that
# reaches the configured percentage without weakening the EC2 hard stop.
USER_DATA_WARNING_BYTES=$((
  (USER_DATA_LIMIT_BYTES * USER_DATA_WARNING_PERCENT + 99) / 100
))
ATTEMPT_ID="${MG_SCAN_ATTEMPT_ID:-$(date -u +%Y%m%dT%H%M%SZ)-$$}"
if ! [[ "$ATTEMPT_ID" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "ERROR: MG_SCAN_ATTEMPT_ID contains unsupported characters." >&2
  exit 2
fi
if [ "${MG_EC2_UPLOAD:-0}" != "0" ]; then
  echo "ERROR: MG_EC2_UPLOAD is disabled for provenance-gated fleet runs; " \
    "per-repository upload occurs before shard completion." >&2
  exit 2
fi

# R934 Sprint 6 v8 Phase 2.5 — normalized-baseline gate. When
# MG_V8_DEMOTION_LOGIC=0 is set in the launcher env, every shard runs the
# scan with the Phase 5-8 v8 demotion paths gated OFF (scanner still emits
# the v8 per-slot label_name + peer_labels shape, classification stays at
# v7-final). Unset (default) => byte-identical production behaviour (env
# prefix below is empty and scan line is unchanged). NEVER set =0 for a
# scoring run — only for the baseline round.
V8_DEMOTION_LOGIC="${MG_V8_DEMOTION_LOGIC:-}"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  V8_ENV_PREFIX="MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC} "
else
  V8_ENV_PREFIX=""
fi

# ──────────────────────────────────────────────────────────────────
# 439 repos — union of repos_with_active_findings_r953/+_r954_part2/+_r955_part3/
# minus the ratified exclusion manifest (16 basenames) and the R-1 duplicate-tree
# dedupe (armon-go-metrics, zeebe). Dedup by repo name (case-sensitive). LPT
# rebalances the actual shards below; the "── S<n> (N) ──" inline block headers
# preserve origin/legacy provenance ONLY — their counts are historical and are
# NOT the shard plan (use MG_PRINT_SPLIT=1 for the real plan).
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── LPT seed: kibana (~0h59m scan) ──
  "https://github.com/elastic/kibana.git"  # r955_part3
  # ── S3 (17) — proj 0h49m scan — ANCHOR: AppMetrics ──
  "https://github.com/AppMetrics/AppMetrics.git"  # r953
  "https://github.com/DataDog/browser-sdk.git"  # r954_part2
  "https://github.com/certbot/certbot.git"  # r955_part3
  "https://github.com/prometheus/client_golang.git"  # r955_part3
  "https://github.com/grafana/k6.git"  # r955_part3
  "https://github.com/influxdata/kapacitor.git"  # r953
  "https://github.com/m3db/m3.git"  # r953
  "https://github.com/moodle/moodle.git"  # r954_part2
  "https://github.com/Arize-ai/phoenix.git"  # r953
  "https://github.com/PrefectHQ/prefect.git"  # r954_part2
  "https://github.com/RasaHQ/rasa.git"  # r954_part2
  "https://github.com/envoyproxy/ratelimit.git"  # r953
  "https://github.com/getsentry/sentry-python.git"  # r954_part2
  "https://github.com/sst/sst.git"  # r955_part3
  "https://github.com/xtdb/xtdb.git"  # r954_part2
  "https://github.com/openzipkin/zipkin.git"  # r954_part2
  # ── S4 (17) — proj 0h49m scan — ANCHOR: agent ──
  "https://github.com/grafana/agent.git"  # r953
  "https://github.com/aws/aws-sdk-go-v2.git"  # r954_part2
  "https://github.com/bitnami/charts.git"  # r953
  "https://github.com/cyclops-ui/cyclops.git"  # r955_part3
  "https://github.com/apache/dubbo.git"  # r953
  "https://github.com/BerriAI/litellm.git"  # r953
  "https://github.com/google/mtail.git"  # r954_part2
  "https://github.com/hashicorp/nomad-autoscaler.git"  # r953
  "https://github.com/VictoriaMetrics/operator.git"  # r953
  "https://github.com/prometheus/prometheus.git"  # r953
  "https://github.com/crossplane/provider-aws.git"  # r954_part2
  "https://github.com/apache/rocketmq-connect.git"  # r954_part2
  "https://github.com/microsoft/semantic-kernel.git"  # r953
  "https://github.com/syncthing/syncthing.git"  # r953
  "https://github.com/palantir/tritium.git"  # r955_part3
  # ── S5 (19) — proj 0h49m scan — ANCHOR: amazon-cloudwatch-agent ──
  "https://github.com/aws/amazon-cloudwatch-agent.git"  # r954_part2
  "https://github.com/apache/apisix.git"  # r954_part2
  "https://github.com/dexidp/dex.git"  # r955_part3
  "https://github.com/forem/forem.git"  # r954_part2
  "https://github.com/grpc/grpc-go.git"  # r955_part3
  "https://github.com/highlight/highlight.git"  # r953
  "https://github.com/dropwizard/metrics.git"  # r953
  "https://github.com/micrometer-metrics/micrometer.git"  # r953
  "https://github.com/mongodb/mongo.git"  # r955_part3
  "https://github.com/prometheus/node_exporter.git"  # r953
  "https://github.com/open-telemetry/opentelemetry-go-contrib.git"  # r953
  "https://github.com/Radarr/Radarr.git"  # r954_part2
  "https://github.com/seata/seata.git"  # r953
  "https://github.com/apache/shardingsphere.git"  # r953
  "https://github.com/skypilot-org/skypilot.git"  # r953
  "https://github.com/vapor/vapor.git"  # r955_part3
  # ── S6 (21) — proj 0h49m scan — ANCHOR: argo-events ──
  "https://github.com/argoproj/argo-events.git"  # r954_part2
  "https://github.com/dotnet/aspire.git"  # r953
  "https://github.com/aws-observability/aws-otel-collector.git"  # r953
  "https://github.com/backstage/backstage.git"  # r953
  "https://github.com/camunda/camunda.git"  # r953
  "https://github.com/crowdsecurity/crowdsec.git"  # r953
  "https://github.com/dagster-io/dagster.git"  # r955_part3
  "https://github.com/DataDog/datadog-operator.git"  # r953
  "https://github.com/DataDog/dd-trace-java.git"  # r953
  "https://github.com/kubernetes-sigs/external-dns.git"  # r953
  "https://github.com/inngest/inngest.git"  # r954_part2
  "https://github.com/DataDog/integrations-core.git"  # r953
  "https://github.com/micronaut-projects/micronaut-micrometer.git"  # r953
  "https://github.com/netbirdio/netbird.git"  # r953
  "https://github.com/paritytech/polkadot-sdk.git"  # r953
  "https://github.com/apache/samza.git"  # r953
  "https://github.com/getsentry/sentry-go.git"  # r955_part3
  "https://github.com/Netflix/spectator.git"  # r954_part2
  "https://github.com/ToolJet/ToolJet.git"  # r953
  "https://github.com/typeorm/typeorm.git"  # r955_part3
  # ── S7 (21) — proj 0h49m scan — ANCHOR: airflow ──
  "https://github.com/apache/airflow.git"  # r953
  "https://github.com/caddyserver/caddy.git"  # r953
  "https://github.com/apache/camel.git"  # r953
  "https://github.com/dapr/dapr.git"  # r955_part3
  "https://github.com/discourse/discourse.git"  # r954_part2
  "https://github.com/dittofeed/dittofeed.git"  # r954_part2
  "https://github.com/apache/druid.git"  # r954_part2
  "https://github.com/Azure/durabletask.git"  # r954_part2
  "https://github.com/open-policy-agent/gatekeeper.git"  # r955_part3
  "https://github.com/apache/hudi.git"  # r953
  "https://github.com/ory/hydra.git"  # r955_part3
  "https://github.com/akuity/kargo.git"  # r954_part2
  "https://github.com/kata-containers/kata-containers.git"  # r953
  "https://github.com/go-kit/kit.git"  # r955_part3
  "https://github.com/prometheus/mysqld_exporter.git"  # r953
  "https://github.com/open-telemetry/opentelemetry-operator.git"  # r953
  "https://github.com/vapor/queues.git"  # r953
  "https://github.com/Sonarr/Sonarr.git"  # r954_part2
  "https://github.com/spring-projects/spring-kafka.git"  # r955_part3
  "https://github.com/trufflesecurity/trufflehog.git"  # r953
  # ── S8 (21) — proj 0h49m scan — ANCHOR: activepieces ──
  "https://github.com/activepieces/activepieces.git"  # r954_part2
  "https://github.com/kubernetes/apiserver.git"  # r953
  "https://github.com/elastic/apm-agent-python.git"  # r953
  "https://github.com/hibiken/asynq.git"  # r955_part3
  "https://github.com/Netflix/conductor.git"  # r954_part2
  "https://github.com/coredns/coredns.git"  # r955_part3
  "https://github.com/electric-sql/electric.git"  # r953
  "https://github.com/knative/eventing.git"  # r953
  "https://github.com/grpc-ecosystem/go-grpc-prometheus.git"  # r954_part2
  "https://github.com/apache/iceberg.git"  # r953
  "https://github.com/Kong/kong.git"  # r954_part2
  "https://github.com/kubernetes/kube-state-metrics.git"  # r954_part2
  "https://github.com/nmap/nmap.git"  # r955_part3
  "https://github.com/openhab/openhab-core.git"  # r953
  "https://github.com/open-telemetry/opentelemetry-java-instrumentation.git"  # r955_part3
  "https://github.com/pulumi/pulumi.git"  # r955_part3
  "https://github.com/risingwavelabs/risingwave.git"  # r953
  "https://github.com/dart-lang/sdk.git"  # r954_part2
  "https://github.com/sensu/sensu-go.git"  # r953
  "https://github.com/spiffe/spire.git"  # r955_part3
  "https://github.com/spring-cloud/spring-cloud-gateway.git"  # r955_part3
  # ── S9 (21) — proj 0h49m scan — ANCHOR: argo-cd ──
  "https://github.com/argoproj/argo-cd.git"  # r953
  "https://github.com/centrifugal/centrifugo.git"  # r953
  "https://github.com/distribution/distribution.git"  # r953
  "https://github.com/emitter-io/emitter.git"  # r955_part3
  "https://github.com/openfaas/faas.git"  # r955_part3
  "https://github.com/open-feature/flagd.git"  # r953
  "https://github.com/gitlabhq/gitlabhq.git"  # r953
  "https://github.com/grafana/grafana-operator.git"  # r953
  "https://github.com/DataDog/integrations-extras.git"  # r954_part2
  "https://github.com/keycloak/keycloak.git"  # r953
  "https://github.com/kubernetes/minikube.git"  # r955_part3
  "https://github.com/mysql-net/MySqlConnector.git"  # r953
  "https://github.com/nerves-hub/nerves_hub_web.git"  # r953
  "https://github.com/nodejs/node.git"  # r955_part3
  "https://github.com/apache/pinot.git"  # r953
  "https://github.com/pytorch/pytorch.git"  # r955_part3
  "https://github.com/getsentry/snuba.git"  # r953
  "https://github.com/apache/solr.git"  # r954_part2
  "https://github.com/planetscale/vitess-operator.git"  # r953
  # ── S10 (21) — proj 0h49m scan — ANCHOR: alloy ──
  "https://github.com/grafana/alloy.git"  # r953
  "https://github.com/runatlantis/atlantis.git"  # r955_part3
  "https://github.com/Infisical/infisical.git"  # r953
  "https://github.com/jina-ai/jina.git"  # r954_part2
  "https://github.com/provectus/kafka-ui.git"  # r955_part3
  "https://github.com/kserve/kserve.git"  # r953
  "https://github.com/Cysharp/MagicOnion.git"  # r953
  "https://github.com/metriport/metriport.git"  # r955_part3
  "https://github.com/newrelic/node-newrelic.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-demo.git"  # r953
  "https://github.com/tektoncd/pipeline.git"  # r955_part3
  "https://github.com/pixie-io/pixie.git"  # r953
  "https://github.com/apache/rocketmq.git"  # r953
  "https://github.com/apollographql/router.git"  # r954_part2
  "https://github.com/dotnet/runtime.git"  # r953
  "https://github.com/signalfx/signalfx-go-tracing.git"  # r955_part3
  # ── S11 (21) — proj 0h49m scan — ANCHOR: cadvisor ──
  "https://github.com/google/cadvisor.git"  # r955_part3
  "https://github.com/alibaba/canal.git"  # r954_part2
  "https://github.com/concourse/concourse.git"  # r953
  "https://github.com/hyperledger/fabric.git"  # r953
  "https://github.com/grafana/grafana.git"  # r953
  "https://github.com/infinispan/infinispan.git"  # r953
  "https://github.com/kubernetes-sigs/kustomize.git"  # r955_part3
  "https://github.com/pydantic/logfire.git"  # r955_part3
  "https://github.com/alibaba/nacos.git"  # r953
  "https://github.com/aws-observability/observability-best-practices.git"  # r953
  "https://github.com/plotly/plotly.py.git"  # r955_part3
  "https://github.com/percona/pmm.git"  # r953
  "https://github.com/prometheus-net/prometheus-net.git"  # r955_part3
  "https://github.com/saltstack/salt.git"  # r955_part3
  "https://github.com/triton-inference-server/server.git"  # r955_part3
  "https://github.com/zalando/skipper.git"  # r953
  "https://github.com/thanos-io/thanos.git"  # r953
  "https://github.com/triggerdotdev/trigger.dev.git"  # r954_part2
  "https://github.com/unkeyed/unkey.git"  # r953
  "https://github.com/volcano-sh/volcano.git"  # r953
  # ── S12 (21) — proj 0h49m scan — ANCHOR: boundary ──
  "https://github.com/hashicorp/boundary.git"  # r955_part3
  "https://github.com/influxdata/chronograf.git"  # r954_part2
  "https://github.com/circonus-labs/circonus-unified-agent.git"  # r955_part3
  "https://github.com/cloudnative-pg/cloudnative-pg.git"  # r953
  "https://github.com/confident-ai/deepeval.git"  # r954_part2
  "https://github.com/django/django.git"  # r954_part2
  "https://github.com/envoyproxy/envoy.git"  # r954_part2
  "https://github.com/OpenFeign/feign.git"  # r953
  "https://github.com/apache/flink.git"  # r953
  "https://github.com/fluxcd/flux.git"  # r955_part3
  "https://github.com/javalin/javalin.git"  # r954_part2
  "https://github.com/grafana/loki.git"  # r953
  "https://github.com/mage-ai/mage-ai.git"  # r953
  "https://github.com/metallb/metallb.git"  # r953
  "https://github.com/GoogleCloudPlatform/monitoring-dashboard-samples.git"  # r954_part2
  "https://github.com/prometheus-operator/prometheus-operator.git"  # r953
  "https://github.com/temporalio/sdk-go.git"  # r955_part3
  "https://github.com/tensorflow/tensorflow.git"  # r953
  "https://github.com/pingcap/tidb.git"  # r953
  # ── S13 (21) — proj 0h49m scan — ANCHOR: authelia ──
  "https://github.com/authelia/authelia.git"  # r954_part2
  "https://github.com/grpc-ecosystem/go-grpc-middleware.git"  # r955_part3
  "https://github.com/great-expectations/great_expectations.git"  # r953
  "https://github.com/apache/hive.git"  # r953
  "https://github.com/immich-app/immich.git"  # r954_part2
  "https://github.com/mastodon/mastodon.git"  # r954_part2
  "https://github.com/meilisearch/meilisearch.git"  # r953
  "https://github.com/netdata/netdata.git"  # r953
  "https://github.com/quarkusio/quarkus.git"  # r953
  "https://github.com/readysettech/readyset.git"  # r953
  "https://github.com/resilience4j/resilience4j.git"  # r955_part3
  "https://github.com/SeldonIO/seldon-core.git"  # r953
  "https://github.com/prometheus/snmp_exporter.git"  # r954_part2
  "https://github.com/spring-projects/spring-batch.git"  # r953
  "https://github.com/vectordotdev/vector.git"  # r953
  "https://github.com/vllm-project/vllm.git"  # r953
  "https://github.com/wildfly/wildfly.git"  # r955_part3
  # ── S14 (21) — proj 0h49m scan — ANCHOR: appsmith ──
  "https://github.com/ArroyoSystems/arroyo.git"  # r954_part2
  "https://github.com/grpc/grpc.git"  # r955_part3
  "https://github.com/apache/hadoop.git"  # r953
  "https://github.com/prometheus/haproxy_exporter.git"  # r954_part2
  "https://github.com/goharbor/harbor.git"  # r953
  "https://github.com/newrelic/helm-charts.git"  # r954_part2
  "https://github.com/http4k/http4k.git"  # r955_part3
  "https://github.com/langfuse/langfuse.git"  # r954_part2
  "https://github.com/elastic/logstash.git"  # r954_part2
  "https://github.com/kubernetes-sigs/metrics-server.git"  # r954_part2
  "https://github.com/neondatabase/neon.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"  # r955_part3
  "https://github.com/openyurtio/openyurt.git"  # r953
  "https://github.com/tikv/pd.git"  # r953
  "https://github.com/apache/pulsar.git"  # r953
  "https://github.com/rancher/rancher.git"  # r953
  "https://github.com/getsentry/sentry-javascript.git"  # r954_part2
  "https://github.com/slok/sloth.git"  # r955_part3
  "https://github.com/Unleash/unleash.git"  # r953
  # ── S15 (21) — proj 0h49m scan — ANCHOR: beyla ──
  "https://github.com/grafana/beyla.git"  # r953
  "https://github.com/projectcalico/calico.git"  # r953
  "https://github.com/CnosDB/cnosdb.git"  # r954_part2
  "https://github.com/influxdata/community-templates.git"  # r953
  "https://github.com/containerd/containerd.git"  # r953
  "https://github.com/cosmos/cosmos-sdk.git"  # r953
  "https://github.com/dotnet/dotnet-monitor.git"  # r954_part2
  "https://github.com/EventStore/EventStore.git"  # r953
  "https://github.com/fluxcd/flagger.git"  # r955_part3
  "https://github.com/prometheus-community/helm-charts.git"  # r954_part2
  "https://github.com/grafana/jsonnet-libs.git"  # r953
  "https://github.com/minio/minio.git"  # r953
  "https://github.com/moleculerjs/moleculer.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-rust.git"  # r955_part3
  "https://github.com/Quartznet/quartznet.git"  # r953
  "https://github.com/getsentry/sentry.git"  # r953
  "https://github.com/supabase/supabase.git"  # r955_part3
  "https://github.com/gravitational/teleport.git"  # r953
  "https://github.com/grafana/tempo.git"  # r953
  # ── S16 (21) — proj 0h49m scan — ANCHOR: argo-workflows ──
  "https://github.com/argoproj/argo-workflows.git"  # r954_part2
  "https://github.com/automatisch/automatisch.git"  # r954_part2
  "https://github.com/cerbos/cerbos-sdk-node.git"  # r954_part2
  "https://github.com/glasskube/glasskube.git"  # r955_part3
  "https://github.com/VictoriaMetrics/helm-charts.git"  # r954_part2
  "https://github.com/k3s-io/k3s.git"  # r955_part3
  "https://github.com/kamon-io/kamon.git"  # r955_part3
  "https://github.com/metabase/metabase.git"  # r954_part2
  "https://github.com/grafana/mimir.git"  # r953
  "https://github.com/zalando/nakadi.git"  # r953
  "https://github.com/NuGet/NuGetGallery.git"  # r953
  "https://github.com/getredash/redash.git"  # r953
  "https://github.com/DataDog/terraform-provider-datadog.git"  # r954_part2
  "https://github.com/baptisteArno/typebot.io.git"  # r954_part2
  # ── S17 (21) — proj 0h49m scan — ANCHOR: aws-cdk ──
  "https://github.com/aws/aws-cdk.git"  # r954_part2
  "https://github.com/apache/camel-k.git"  # r953
  "https://github.com/bitwarden/clients.git"  # r955_part3
  "https://github.com/elastic/cloud-on-k8s.git"  # r953
  "https://github.com/hashicorp/consul.git"  # r953
  "https://github.com/DataDog/dd-trace-py.git"  # r954_part2
  "https://github.com/voxel51/fiftyone.git"  # r955_part3
  "https://github.com/Netflix/genie.git"  # r953
  "https://github.com/solo-io/gloo.git"  # r955_part3
  "https://github.com/istio/istio.git"  # r953
  "https://github.com/laudspeaker/laudspeaker.git"  # r954_part2
  "https://github.com/llvm/llvm-project.git"  # r954_part2
  "https://github.com/traceloop/openllmetry.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-collector-contrib.git"  # r953
  "https://github.com/jenkinsci/prometheus-plugin.git"  # r953
  "https://github.com/apache/spark.git"  # r954_part2
  "https://github.com/supabase/supavisor.git"  # r953
  "https://github.com/cilium/tetragon.git"  # r953
  # ── S18 (16) — proj 0h49m scan — ANCHOR: apm-agent-java ──
  "https://github.com/elastic/apm-agent-java.git"  # r954_part2
  "https://github.com/argoproj/argo-rollouts.git"  # r953
  "https://github.com/honeycombio/beeline-go.git"  # r955_part3
  "https://github.com/DataDog/dd-trace-go.git"  # r954_part2
  "https://github.com/directus/directus.git"  # r955_part3
  "https://github.com/dragonflyoss/Dragonfly2.git"  # r953
  "https://github.com/prometheus-community/elasticsearch_exporter.git"  # r953
  "https://github.com/falcosecurity/falcosidekick.git"  # r953
  "https://github.com/microsoft/onnxruntime.git"  # r955_part3
  "https://github.com/open-policy-agent/opa.git"  # r955_part3
  "https://github.com/pomerium/pomerium.git"  # r953
  "https://github.com/PostHog/posthog.git"  # r953
  "https://github.com/oliver006/redis_exporter.git"  # r953
  "https://github.com/prometheus-community/windows_exporter.git"  # r954_part2
  # ── S19 (18) — proj 0h49m scan — ANCHOR: aptabase ──
  "https://github.com/aptabase/aptabase.git"  # r954_part2
  "https://github.com/determined-ai/determined.git"  # r953
  "https://github.com/flipt-io/flipt.git"  # r955_part3
  "https://github.com/kubernetes/ingress-nginx.git"  # r953
  "https://github.com/apache/kafka.git"  # r953
  "https://github.com/danielqsj/kafka_exporter.git"  # r953
  "https://github.com/matomo-org/matomo.git"  # r954_part2
  "https://github.com/Shopify/sarama.git"  # r953
  "https://github.com/scylladb/scylladb.git"  # r955_part3
  "https://github.com/signoz/signoz.git"  # r953
  "https://github.com/Stirling-Tools/Stirling-PDF.git"  # r953
  "https://github.com/strimzi/strimzi-kafka-operator.git"  # r953
  "https://github.com/tikv/tikv.git"  # r953
  "https://github.com/micrometer-metrics/tracing.git"  # r954_part2
  "https://github.com/ydb-platform/ydb.git"  # r955_part3
  "https://github.com/Netflix/zuul.git"  # r953
  # ── S20 (18) — proj 0h49m scan — ANCHOR: ansible ──
  "https://github.com/ansible/awx.git"  # r953
  "https://github.com/cert-manager/cert-manager.git"  # r953
  "https://github.com/chaos-mesh/chaos-mesh.git"  # r953
  "https://github.com/cypress-io/cypress.git"  # r955_part3
  # DEDUPE R-1 (2026-07-29): armon/go-metrics REMOVED — duplicate tree of
  # hashicorp/go-metrics (the upstream moved orgs). Evidence: round1036-attempt6
  # repo_shas.json records BOTH clones at HEAD 0f8560f2c9afb58e0221c83cb9043a58
  # 88f22749, so scanning both double-counted one codebase in the denominator.
  # hashicorp/go-metrics (below, S21 block) is the surviving copy.
  "https://github.com/http4s/http4s.git"  # r953
  "https://github.com/Netflix/Hystrix.git"  # r954_part2
  "https://github.com/clastix/kamaji.git"  # r955_part3
  "https://github.com/kedacore/keda.git"  # r953
  "https://github.com/linkerd/linkerd2.git"  # r953
  "https://github.com/JasperFx/marten.git"  # r953
  "https://github.com/MaterializeInc/materialize.git"  # r953
  "https://github.com/meshery/meshery.git"  # r955_part3
  "https://github.com/hashicorp/nomad.git"  # r953
  "https://github.com/OpenAPITools/openapi-generator.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-go.git"  # r955_part3
  "https://github.com/openrewrite/rewrite.git"  # r953
  # ── S21 (19) — proj 0h49m scan — ANCHOR: aptos-core ──
  "https://github.com/aptos-labs/aptos-core.git"  # r953
  "https://github.com/apache/beam.git"  # r953
  "https://github.com/firebase/firebase-js-sdk.git"  # r954_part2
  "https://github.com/hashicorp/go-metrics.git"  # r954_part2
  "https://github.com/jaegertracing/jaeger-operator.git"  # r955_part3
  "https://github.com/jooby-project/jooby.git"  # r955_part3
  "https://github.com/go-kratos/kratos.git"  # r955_part3
  "https://github.com/MassTransit/MassTransit.git"  # r953
  "https://github.com/vercel/next.js.git"  # r955_part3
  "https://github.com/thanos-io/objstore.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-java.git"  # r955_part3
  "https://github.com/open-telemetry/opentelemetry-js.git"  # r955_part3
  "https://github.com/apple/swift.git"  # r954_part2
  "https://github.com/vitessio/vitess.git"  # r953
  # ── S22 (20) — proj 0h49m scan — ANCHOR: alertmanager ──
  "https://github.com/prometheus/alertmanager.git"  # r953
  "https://github.com/bentoml/BentoML.git"  # r955_part3
  "https://github.com/uber/cadence.git"  # r955_part3
  "https://github.com/calcom/cal.com.git"  # r955_part3
  "https://github.com/cilium/cilium.git"  # r953
  "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"  # r954_part2
  "https://github.com/elastic/elasticsearch.git"  # r953
  "https://github.com/external-secrets/external-secrets.git"  # r953
  "https://github.com/deepset-ai/haystack.git"  # r954_part2
  "https://github.com/ory/keto.git"  # r955_part3
  "https://github.com/marqo-ai/marqo.git"  # r953
  "https://github.com/meteor/meteor.git"  # r955_part3
  "https://github.com/ray-project/ray.git"  # r953
  "https://github.com/knative/serving.git"  # r955_part3
  "https://github.com/traefik/traefik.git"  # r953
  "https://github.com/tsenart/vegeta.git"  # r953
  # ── S23 (20) — proj 0h49m scan — ANCHOR: apm-agent-nodejs ──
  "https://github.com/elastic/apm-agent-nodejs.git"  # r955_part3
  "https://github.com/Azure/azure-monitor-baseline-alerts.git"  # r954_part2
  "https://github.com/cortexproject/cortex.git"  # r953
  "https://github.com/etcd-io/etcd.git"  # r953
  "https://github.com/rancher/fleet.git"  # r953
  "https://github.com/hummingbird-project/hummingbird.git"  # r953
  "https://github.com/codenotary/immudb.git"  # r953
  "https://github.com/Netflix/mantis.git"  # r953
  "https://github.com/prestodb/presto.git"  # r955_part3
  "https://github.com/spring-projects/spring-boot.git"  # r953
  "https://github.com/tailscale/tailscale.git"  # r953
  "https://github.com/microsoft/vscode.git"  # r954_part2
  "https://github.com/wandb/wandb.git"  # r955_part3
  # ── S24 (20) — proj 0h49m scan — ANCHOR: bagisto ──
  "https://github.com/apache/cassandra.git"  # r953
  "https://github.com/cloudflare/cloudflared.git"  # r953
  "https://github.com/go-micro/go-micro.git"  # r953
  "https://github.com/jaegertracing/jaeger-ui.git"  # r954_part2
  "https://github.com/liqotech/liqo.git"  # r953
  "https://github.com/kube-logging/logging-operator.git"  # r953
  "https://github.com/mlflow/mlflow.git"  # r955_part3
  "https://github.com/numpy/numpy.git"  # r955_part3
  "https://github.com/cloudflare/pint.git"  # r954_part2
  "https://github.com/prometheus/pushgateway.git"  # r954_part2
  "https://github.com/robusta-dev/robusta.git"  # r953
  "https://github.com/SonarSource/sonarqube.git"  # r953
  "https://github.com/influxdata/telegraf.git"  # r955_part3
  "https://github.com/uptrace/uptrace.git"  # r953
  "https://github.com/vitest-dev/vitest.git"  # r955_part3
  # DEDUPE R-1 (2026-07-29): camunda/zeebe REMOVED — duplicate tree of
  # camunda/camunda (zeebe was absorbed into the camunda monorepo). Evidence:
  # round1036-attempt6 repo_shas.json records BOTH clones at HEAD
  # 4761c2beb5e7fc01c8425978accceb9edaaa31ec, so scanning both double-counted
  # one codebase in the denominator. camunda/camunda is the surviving copy.
  # ── S25 (20) — proj 0h49m scan — ANCHOR: aws-load-balancer-controller ──
  "https://github.com/kubernetes-sigs/aws-load-balancer-controller.git"  # r953
  "https://github.com/camunda/camunda-bpm-platform.git"  # r955_part3
  "https://github.com/openshift/cluster-monitoring-operator.git"  # r954_part2
  "https://github.com/wundergraph/cosmo.git"  # r953
  "https://github.com/apache/dubbo-go.git"  # r953
  "https://github.com/FerretDB/FerretDB.git"  # r953
  "https://github.com/apache/geode.git"  # r953
  "https://github.com/hatchet-dev/hatchet.git"  # r953
  "https://github.com/kubernetes/kubernetes.git"  # r953
  "https://github.com/mem0ai/mem0.git"  # r955_part3
  "https://github.com/moby/moby.git"  # r955_part3
  "https://github.com/openfga/openfga.git"  # r955_part3
  "https://github.com/openobserve/openobserve.git"  # r953
  "https://github.com/sofastack/sofa-rpc.git"  # r953
  # ── S26 (20) — proj 0h49m scan — ANCHOR: ApplicationInsights-dotnet ──
  "https://github.com/microsoft/ApplicationInsights-dotnet.git"  # r955_part3
  "https://github.com/home-assistant/core.git"  # r955_part3
  "https://github.com/DataDog/datadog-agent.git"  # r953
  "https://github.com/Effect-TS/effect.git"  # r954_part2
  "https://github.com/google/go-cloud.git"  # r955_part3
  "https://github.com/elastic/go-elasticsearch.git"  # r955_part3
  "https://github.com/ethereum/go-ethereum.git"  # r955_part3
  "https://github.com/kyverno/kyverno.git"  # r953
  "https://github.com/milvus-io/milvus.git"  # r953
  "https://github.com/apache/nifi.git"  # r953
  "https://github.com/ory/oathkeeper.git"  # r953
  "https://github.com/rclone/rclone.git"  # r953
  "https://github.com/facebook/react-native.git"  # r954_part2
  "https://github.com/supabase/realtime.git"  # r953
  "https://github.com/spring-projects/spring-amqp.git"  # r955_part3
  "https://github.com/prometheus/statsd_exporter.git"  # r953
  "https://github.com/weaviate/weaviate.git"  # r953
  "https://github.com/zulip/zulip.git"  # r955_part3
  # ── S27 (20) — proj 0h49m scan — ANCHOR: artillery ──
  "https://github.com/artilleryio/artillery.git"  # r953
  "https://github.com/kubernetes/autoscaler.git"  # r953
  "https://github.com/Azure/azure-webjobs-sdk.git"  # r954_part2
  "https://github.com/prometheus/blackbox_exporter.git"  # r954_part2
  "https://github.com/bytebase/bytebase.git"  # r955_part3
  "https://github.com/kubernetes-sigs/cluster-api.git"  # r953
  "https://github.com/coder/coder.git"  # r953
  "https://github.com/crossplane/crossplane.git"  # r953
  "https://github.com/DataDog/dd-trace-js.git"  # r954_part2
  "https://github.com/jaegertracing/jaeger.git"  # r954_part2
  "https://github.com/magento/magento2.git"  # r955_part3
  "https://github.com/dotnet/orleans.git"  # r953
  "https://github.com/authzed/spicedb.git"  # r954_part2
  "https://github.com/grafana/synthetic-monitoring-agent.git"  # r953
  "https://github.com/softwaremill/tapir.git"  # r955_part3
  "https://github.com/VictoriaMetrics/VictoriaMetrics.git"  # r953
  "https://github.com/grafana/xk6-browser.git"  # r955_part3
  # ── S28 (20) — proj 0h49m scan — ANCHOR: armeria ──
  "https://github.com/Budibase/budibase.git"  # r954_part2
  "https://github.com/flutter/flutter.git"  # r954_part2
  "https://github.com/fatedier/frp.git"  # r955_part3
  "https://github.com/envoyproxy/gateway.git"  # r953
  "https://github.com/github/gh-ost.git"  # r955_part3
  "https://github.com/zeromicro/go-zero.git"  # r955_part3
  "https://github.com/oracle/helidon.git"  # r953
  "https://github.com/ipfs/kubo.git"  # r955_part3
  "https://github.com/mattermost/mattermost.git"  # r953
  "https://github.com/n8n-io/n8n.git"  # r953
  "https://github.com/Odoo/odoo.git"  # r954_part2
  "https://github.com/kubecost/opencost.git"  # r953
  "https://github.com/App-vNext/Polly.git"  # r953
  "https://github.com/prometheus-community/postgres_exporter.git"  # r953
  "https://github.com/timescale/promscale.git"  # r953
  "https://github.com/RocketChat/Rocket.Chat.git"  # r953
)

# ── REPO_WEIGHTS_SEC — measured per-repo EC2 scan wall time (seconds) ───
# ONE integer per REPOS[] entry, SAME ORDER (440 values). Each value is the
# per-repo max SCAN_RESULT `elapsed=` across round1044-attempt2 and
# round1045 (c7g.8xlarge, 40 shards). Drives the LPT balancer below:
# repos scan sequentially within a shard, so shard wall == sum of its repos'
# scan times. Keep in sync with REPOS — on count mismatch the balancer logs a
# warning and falls back to the old even-by-count split.
#
# REGENERATED 2026-08-12 [AUTH] (post fleet-reliability fixes + 440->439
# corpus ruling) from the two most recent full-corpus rounds on POST-hang-fix
# engines — round1048 (30 clean shards + S38's full log; engine ff88c7ce4)
# and round1049 (39/40 + S21 via its attempt log; engine 33fb4db65) —
# per-repo max of SCAN_RESULT elapsed; 439/439 resolved, zero fallbacks
# (round1045 walls are stale for this purpose: they predate the linear-census
# fix ed766b886 AND the Rich-off-TTY fix, both of which change walls).
# The table sums to 48,904s; the LPT floor is `runtime` (dotnet/runtime) at
# 3,511s; kibana is second. The C#-heavy slowdown cluster first
# registered as CAMPAIGN ROW D-PERF (2026-07-29, coordinator-owned — do NOT
# investigate from this file) persists in these rounds; the historical
# transition numbers (runtime 538s -> 3,192s, 5.93x, plus orleans/
# semantic-kernel/aspire/marten/EventStore/MySqlConnector/signoz/
# opentelemetry-go) are recorded in git history of this header.
# Digest of the single-space-joined values:
# 8a678dc3a36b50c578f568a1e88ea147f43374d11d51cd32b26dc68cfbdcc564.
#
# NOTE (fleet shape): with a 3,511s unsplittable repo the makespan floor at ANY
# shard count is 3,511s, while total/28 is only 1,747s — the 28-shard ideal
# load sits far UNDER the floor. NUM_SHARDS ~14 (48,904/3,511) hits the same
# makespan; the 1044-1049 rounds ran 40 shards as a capacity/isolation hedge —
# the shape remains a Yossi/coordinator call.
#
# Regenerate after editing REPOS (or after any big engine perf change) by
# re-extracting from the two latest full-corpus rounds, in REPOS order:
#   grep -ho 'SCAN_RESULT repo=[^ ]* elapsed=[0-9]*s' \
#     Reports/scans/<round>/shard-S*/shard-S*.log \
#     | sed -E 's/.*repo=([^ ]+) elapsed=([0-9]+)s/\1 \2/'
# then take the per-repo max of the two rounds. NOTE the repo key is the
# COLLISION-PREFIXED basename (newrelic-helm-charts, hashicorp-go-metrics, ...),
# matching the clone loop's naming — see COLLISION_NAMES below. R-1 dedupe
# removed armon/go-metrics, so `go-metrics` no longer AUTO-collides; per the R-1
# report-name-stability ruling it is held in PINNED_COLLISION_NAMES so the
# surviving hashicorp copy keeps reporting as `hashicorp-go-metrics`.
REPO_WEIGHTS_SEC=(
  # 439 entries — REGENERATED 2026-08-12 [AUTH]: per-repo max of round1048 +
  # round1049 (the two latest full-corpus rounds on post-hang-fix engines;
  # round1045 walls are stale — they predate the linear-census fix and the
  # Rich-off-TTY fix). Kept in lockstep with REPOS above (439/439).
  1656 115 23 8 32 64 41 70 432 57 38 13 22 10 70 18
  19 152 384 35 26 80 53 14 22 58 100 62 18 188 37 50
  75 11 28 35 37 93 29 102 474 38 51 73 39 76 39 9
  44 489 13 165 472 45 61 53 265 45 161 161 16 72 82 31
  26 37 137 35 69 36 252 95 115 42 113 181 34 74 50 50
  58 15 15 62 7 115 45 82 460 73 16 31 52 44 46 87
  14 139 20 26 15 104 575 77 120 99 29 64 39 102 35 35
  15 20 33 169 34 31 113 37 41 15 55 94 86 15 184 51
  180 30 219 13 207 69 60 53 22 31 98 56 57 98 3511 42
  25 163 63 52 425 94 50 9 86 22 18 71 32 52 10 47
  70 91 130 71 96 41 36 58 21 19 34 15 529 32 8 1056
  51 54 10 51 61 143 296 46 14 16 100 32 41 15 81 979
  27 50 46 10 41 28 66 60 12 30 287 10 61 6 27 82
  45 35 31 39 45 88 217 174 135 23 68 96 95 9 37 72
  137 168 157 35 11 7 77 22 19 52 224 253 398 181 81 61
  21 32 16 60 15 203 298 17 66 19 59 52 93 43 168 49
  141 22 88 23 117 89 27 210 9 221 32 69 8 84 65 38
  28 153 40 66 15 36 84 34 58 937 15 25 47 68 45 31
  126 13 32 16 17 380 122 49 187 36 625 34 23 44 93 111
  9 48 40 52 45 139 211 342 105 877 600 108 277 296 59 13
  28 60 84 129 447 27 155 31 94 103 30 21 107 106 326 12
  456 170 15 43 8 69 55 82 67 14 27 19 265 55 39 15
  45 269 101 250 74 782 63 77 49 23 19 44 59 106 11 76
  13 14 137 88 104 35 61 89 227 64 68 44 241 82 612 21
  109 44 115 30 57 67 398 64 39 229 42 90 209 149 36 50
  62 13 41 11 337 32 38 119 172 18 117 51 675 50 67 47
  163 279 57 21 17 88 22 62 60 14 56 21 51 56 27 172
  357 543 80 37 18 35 130
)

# Basename collisions (the SAME repo name under different orgs) are AUTO-DETECTED
# from the final REPOS array below (after any MG_REPOS_FILE override), so the list
# can never go stale. A hardcoded list previously missed `helm-charts` (newrelic /
# prometheus-community / VictoriaMetrics) and `go-metrics` (armon / hashicorp),
# letting them collide into a single mg_<name>.json that read as one repo "split"
# across shards. Colliding basenames get org-prefixed (e.g. newrelic-helm-charts)
# so every repo produces a unique output and is scanned exactly once in one shard.
# Auto-detection is unioned with PINNED_COLLISION_NAMES (below) so that removing
# one side of a collision cannot silently rename the survivor's report.

# ── MG_REPOS_FILE override (targeted scans, e.g. a Java-only confirm run) ──
# When MG_REPOS_FILE points at a newline-separated list of git URLs, REPLACE the
# hard-coded REPOS corpus with that list, set NUM_SHARDS=${MG_NUM_SHARDS:-28},
# and distribute the repos EVENLY across the shards (round-robin/snake, so any
# big repos pre-sorted to the top land on different shards). Reuses ALL the
# UserData / engine-build / spot / watchdog logic below. Empty => full corpus.
if [ -n "${MG_REPOS_FILE:-}" ]; then
  [ -r "${MG_REPOS_FILE}" ] || { echo "ERROR: MG_REPOS_FILE not readable: ${MG_REPOS_FILE}" >&2; exit 2; }
  # bash-3.2-compatible read (macOS default bash has no `mapfile`).
  REPOS=()
  while IFS= read -r _u || [ -n "$_u" ]; do
    case "$_u" in https://*) REPOS+=("$_u");; esac
  done < "${MG_REPOS_FILE}"
  [ "${#REPOS[@]}" -gt 0 ] || { echo "ERROR: MG_REPOS_FILE has no https:// URLs" >&2; exit 2; }
  NUM_SHARDS="${MG_NUM_SHARDS:-28}"
  [ "${NUM_SHARDS}" -gt "${#REPOS[@]}" ] && NUM_SHARDS="${#REPOS[@]}"
  echo ">>> MG_REPOS_FILE override: ${#REPOS[@]} repos across ${NUM_SHARDS} shards (targeted scan)"
  # Even contiguous split: first (N mod S) shards get one extra.
  _n=${#REPOS[@]}; _base=$(( _n / NUM_SHARDS )); _extra=$(( _n % NUM_SHARDS ))
  SHARD_SIZES=(); SHARD_STARTS=(); _start=0
  for ((_k=0; _k<NUM_SHARDS; _k++)); do
    _sz=$_base; [ "$_k" -lt "$_extra" ] && _sz=$(( _base + 1 ))
    SHARD_SIZES+=("$_sz"); SHARD_STARTS+=("$_start"); _start=$(( _start + _sz ))
  done
fi

# ── MG_REPO_PINS_FILE — pin each clone to an exact commit (default: OFF) ──
# A round that must reproduce an EARLIER round's exact source lines (a re-scan
# canary whose expectations are keyed on `file_path:line_number`) cannot clone
# the default branch: upstream moves, the lines shift, and every exact-line
# expectation silently misses. When MG_REPO_PINS_FILE points at a JSON object
# mapping the shard-side repo NAME (the org-prefixed basename used for
# mg_<name>.json) to a full 40-hex commit, the remote clone loop checks that
# commit out and FAILS THE SHARD if it cannot — a canary that quietly scans a
# different tree than its expectations is worse than a canary that does not run.
# Unset => byte-identical behaviour to before this knob existed (clone HEAD).
REPO_PIN_LINES=""
if [ -n "${MG_REPO_PINS_FILE:-}" ]; then
  [ -r "${MG_REPO_PINS_FILE}" ] || { echo "ERROR: MG_REPO_PINS_FILE not readable: ${MG_REPO_PINS_FILE}" >&2; exit 2; }
  REPO_PIN_LINES="$(python3 -c '
import json, re, sys
raw = json.load(open(sys.argv[1]))
if not isinstance(raw, dict) or not raw:
    sys.exit("MG_REPO_PINS_FILE must be a non-empty JSON object {repo_name: sha}")
for name, sha in sorted(raw.items()):
    if not re.fullmatch(r"[0-9a-f]{40}", str(sha)):
        sys.exit(f"MG_REPO_PINS_FILE: {name} pin is not a full 40-hex sha: {sha!r}")
    if not re.fullmatch(r"[A-Za-z0-9._-]+", str(name)):
        sys.exit(f"MG_REPO_PINS_FILE: unsafe repo name {name!r}")
    print(f"{name} {sha}")
' "${MG_REPO_PINS_FILE}")" || exit 2
  echo ">>> MG_REPO_PINS_FILE: $(printf '%s\n' "${REPO_PIN_LINES}" | grep -c .) clone pins (exact-commit re-scan)"
fi

# PINNED_COLLISION_NAMES — basenames that MUST stay org-prefixed even after they
# stop colliding. Auto-detection alone is not enough once a corpus edit removes
# one side of a collision: the surviving repo would silently start reporting
# under its bare basename, renaming mg_<name>.json / the SCAN_RESULT repo key and
# breaking TP-ledger keys plus every round-over-round join. R-1 (2026-07-29)
# deduped armon/go-metrics out, so `go-metrics` no longer auto-collides —
# hashicorp's surviving copy is pinned here to keep the canonical report name
# `hashicorp-go-metrics` stable across rounds. Space-separated; a pinned name
# with no matching repo in REPOS is a harmless no-op.
PINNED_COLLISION_NAMES="go-metrics"
# Auto-detect cross-org basename collisions (bash 3.2 compatible — no assoc
# arrays). Emits the basenames that appear under MORE THAN ONE distinct org,
# UNIONED with PINNED_COLLISION_NAMES above; those get org-prefixed in the
# per-shard clone loop so they never collide (and never silently rename).
COLLISION_NAMES="$(
  {
    for _u in "${REPOS[@]}"; do
      _bn="$(basename "$_u" .git)"
      _org="$(printf '%s\n' "$_u" | sed -E 's|.*github\.com/([^/]+)/.*|\1|')"
      printf '%s %s\n' "$_bn" "$_org"
    done | sort -u | awk '{print $1}' | uniq -d
    for _p in ${PINNED_COLLISION_NAMES}; do printf '%s\n' "$_p"; done
  } | grep -v '^$' | sort -u | tr '\n' ' ' | sed -E 's/ +$//'
)"
echo ">>> Auto-detected collision basenames (org-prefixed to avoid mg_<name>.json clobber): ${COLLISION_NAMES:-<none>}"

TOTAL_REPOS=${#REPOS[@]}
# LPT_WEIGHTED=1 only when the LPT pack actually ran against a weight table that
# lines up 1:1 with REPOS. The even-by-count fallback and the MG_REPOS_FILE
# override both leave it 0 — in those paths REPO_WEIGHTS_SEC either doesn't
# match REPOS index-for-index or describes a different corpus entirely, so any
# per-repo weight lookup (e.g. the "heaviest repo" floor stat in MG_PRINT_SPLIT)
# would be misaligned fiction. Gate every weight-derived readout on this.
LPT_WEIGHTED=0
# ── Shard balancer (default corpus) ────────────────────────────────────────
# LPT bin-pack by measured per-repo scan time (REPO_WEIGHTS_SEC). Builds
# SHARD_MEMBERS[k] = space-separated REPOS[] indices for shard k. The
# MG_REPOS_FILE override keeps its contiguous even split (converted to
# SHARD_MEMBERS in the unify block just below). Pure awk/sort — bash-3.2 safe.
if [ -z "${MG_REPOS_FILE:-}" ]; then
  if [ "${NUM_SHARDS}" -lt 1 ]; then
    echo "ERROR: NUM_SHARDS must be >= 1." >&2
    exit 2
  fi
  if [ "${#REPO_WEIGHTS_SEC[@]}" -ne "${TOTAL_REPOS}" ]; then
    # Weight table drifted from REPOS — degrade safely to the old even split.
    echo "WARN: REPO_WEIGHTS_SEC has ${#REPO_WEIGHTS_SEC[@]} entries but REPOS has ${TOTAL_REPOS};" >&2
    echo "      regenerate the weight table. Falling back to even-by-count split." >&2
    _base=$(( TOTAL_REPOS / NUM_SHARDS )); _extra=$(( TOTAL_REPOS % NUM_SHARDS ))
    SHARD_SIZES=(); SHARD_STARTS=(); _start=0
    for ((_k=0; _k<NUM_SHARDS; _k++)); do
      _sz=$_base; [ "$_k" -lt "$_extra" ] && _sz=$(( _base + 1 ))
      SHARD_SIZES+=("$_sz"); SHARD_STARTS+=("$_start"); _start=$(( _start + _sz ))
    done
    SHARD_MEMBERS=(); SHARD_EST_MIN=()
    for ((_k=0; _k<NUM_SHARDS; _k++)); do
      _st=${SHARD_STARTS[$_k]}; _sz=${SHARD_SIZES[$_k]}; _mem=""
      for ((_j=_st; _j<_st+_sz; _j++)); do _mem="$_mem $_j"; done
      SHARD_MEMBERS[$_k]="${_mem# }"; SHARD_EST_MIN[$_k]=0
    done
  else
    # Emit "weight idx" per repo, sort heaviest-first (tie: idx asc, so the
    # assignment is stable/deterministic), then greedy-assign each repo to the
    # currently-lightest shard. awk prints "k|count|est_min|idx idx ..." per shard.
    _assign="$(
      _i=0
      while [ "${_i}" -lt "${TOTAL_REPOS}" ]; do
        printf '%s %s\n' "${REPO_WEIGHTS_SEC[$_i]}" "${_i}"
        _i=$(( _i + 1 ))
      done | sort -k1,1rn -k2,2n | awk -v K="${NUM_SHARDS}" '
        BEGIN { for (i=0;i<K;i++) load[i]=0 }
        { idx=$2; wt=$1;
          m=0; for (i=1;i<K;i++) if (load[i]<load[m]) m=i;
          load[m]+=wt; members[m]=members[m] " " idx; cnt[m]++ }
        END { for (i=0;i<K;i++) printf "%d|%d|%d|%s\n", i, cnt[i], int(load[i]/60), members[i] }
      '
    )"
    SHARD_MEMBERS=(); SHARD_EST_MIN=(); _assigned=0
    while IFS='|' read -r _k _cnt _emin _mem; do
      [ -n "${_k}" ] || continue
      SHARD_MEMBERS[$_k]="${_mem# }"
      SHARD_EST_MIN[$_k]="${_emin}"
      _assigned=$(( _assigned + _cnt ))
    done <<EOF_ASSIGN
${_assign}
EOF_ASSIGN
    LPT_WEIGHTED=1
    if [ "${_assigned}" -ne "${TOTAL_REPOS}" ]; then
      echo "ERROR: LPT placed ${_assigned} repos but corpus has ${TOTAL_REPOS}." >&2
      exit 2
    fi
  fi
fi

# Unify: the MG_REPOS_FILE path still computes contiguous SHARD_STARTS/
# SHARD_SIZES above — expand them to SHARD_MEMBERS so the launch loop below is
# identical for both the default LPT path and the targeted-file path.
if [ -n "${MG_REPOS_FILE:-}" ]; then
  SHARD_MEMBERS=(); SHARD_EST_MIN=()
  for ((_k=0; _k<NUM_SHARDS; _k++)); do
    _st=${SHARD_STARTS[$_k]}; _sz=${SHARD_SIZES[$_k]}; _mem=""
    for ((_j=_st; _j<_st+_sz; _j++)); do _mem="$_mem $_j"; done
    SHARD_MEMBERS[$_k]="${_mem# }"; SHARD_EST_MIN[$_k]=0
  done
fi

# MG_PRINT_SPLIT — preview the shard plan (counts + est scan minutes) and exit
# BEFORE any AWS call / launch. Lets you eyeball the balance for a given
# NUM_SHARDS without spending a cent.
if [ -n "${MG_PRINT_SPLIT:-}" ]; then
  echo ">>> Shard plan: ${TOTAL_REPOS} repos / ${NUM_SHARDS} shards (LPT by measured scan time)"
  _tot=0; _maxm=0; _minm=999999; _summ=0
  for ((_k=0; _k<NUM_SHARDS; _k++)); do
    _c=0; for _x in ${SHARD_MEMBERS[$_k]}; do _c=$(( _c + 1 )); done
    _m=${SHARD_EST_MIN[$_k]:-0}
    [ "${_m}" -gt "${_maxm}" ] && _maxm=${_m}
    [ "${_m}" -lt "${_minm}" ] && _minm=${_m}
    _summ=$(( _summ + _m ))
    printf '    S%-3d %3d repos  ~%3sm\n' "$(( _k + 1 ))" "${_c}" "${_m}"
    _tot=$(( _tot + _c ))
  done
  echo ">>> placed ${_tot} repos"
  # Floor stats require a weight table that is index-aligned with REPOS — see
  # LPT_WEIGHTED above. Unweighted paths (MG_REPOS_FILE override, count-mismatch
  # fallback) print the counts only rather than a misaligned "heaviest repo".
  if [ "${LPT_WEIGHTED}" = "1" ]; then
    # A shard can never finish faster than its single heaviest repo (repos are
    # unsplittable and run sequentially), so the achievable makespan at ANY
    # shard count is max(heaviest_repo, total/NUM_SHARDS). Print both so an
    # unbalanced plan is obvious BEFORE spending money: if ideal < floor, the
    # extra shards are pure idle and NUM_SHARDS should come down toward
    # total/heaviest.
    _heavy=0; _heavy_i=0; _i=0
    while [ "${_i}" -lt "${TOTAL_REPOS}" ]; do
      if [ "${REPO_WEIGHTS_SEC[$_i]:-0}" -gt "${_heavy}" ]; then
        _heavy=${REPO_WEIGHTS_SEC[$_i]}; _heavy_i=${_i}
      fi
      _i=$(( _i + 1 ))
    done
    _heavy_m=$(( _heavy / 60 ))
    _ideal_m=$(( _summ / NUM_SHARDS ))
    echo ">>> heaviest repo: $(basename "${REPOS[$_heavy_i]}" .git) ~${_heavy_m}m  <- unsplittable makespan FLOOR"
    echo ">>> ideal load (total/${NUM_SHARDS}): ~${_ideal_m}m | planned makespan: ~${_maxm}m | lightest shard: ~${_minm}m"
    # Only warn when the idle is worth acting on (>10% of the floor). Some slack
    # under the floor is deliberate — it absorbs repo growth between rounds — so
    # a WARN on every run would just get ignored.
    if [ "${_heavy_m}" -gt 0 ] && [ "${_ideal_m}" -lt "$(( _heavy_m * 9 / 10 ))" ]; then
      # Ceiling, not floor: a fractional shard cannot carry the residual load.
      _sweet=$(( (_summ + _heavy_m - 1) / _heavy_m ))
      echo ">>> WARN: ideal load (~${_ideal_m}m) is well BELOW the floor (~${_heavy_m}m) — shards will idle."
      echo "          ~${_sweet} shards would hit the same makespan for less spot spend."
    fi
  fi
  exit 0
fi

# Validate shard selection before the first AWS call. This intentionally avoids
# associative arrays because the canonical launcher runs under macOS bash 3.2.
ONLY_SHARDS_RAW="${MG_ONLY_SHARDS:-}"
ONLY_SHARDS="${ONLY_SHARDS_RAW}"
ONLY_SHARDS="${ONLY_SHARDS//,/ }"
if [ -n "${ONLY_SHARDS_RAW}" ]; then
  if ! [[ "${ONLY_SHARDS}" =~ ^[[:space:]0-9]+$ ]]; then
    echo "ERROR: MG_ONLY_SHARDS must contain only decimal shard numbers." >&2
    exit 2
  fi
  _validated_only_shards=""
  _seen_only_shards=" "
  for _shard in ${ONLY_SHARDS}; do
    if ! [[ "${_shard}" =~ ^[0-9]+$ ]] || \
       [ "$((10#${_shard}))" -lt 1 ] || \
       [ "$((10#${_shard}))" -gt "$NUM_SHARDS" ]; then
      echo "ERROR: MG_ONLY_SHARDS entry '${_shard}' is outside 1..${NUM_SHARDS}." >&2
      exit 2
    fi
    _canonical_shard="$((10#${_shard}))"
    case "${_seen_only_shards}" in
      *" ${_canonical_shard} "*)
        echo "ERROR: MG_ONLY_SHARDS repeats shard ${_canonical_shard}." >&2
        exit 2
        ;;
    esac
    _validated_only_shards="${_validated_only_shards}${_canonical_shard} "
    _seen_only_shards="${_seen_only_shards}${_canonical_shard} "
  done
  if [ -z "${_validated_only_shards}" ]; then
    echo "ERROR: MG_ONLY_SHARDS must select at least one shard." >&2
    exit 2
  fi
  ONLY_SHARDS="${_validated_only_shards% }"
  echo ">>> MG_ONLY_SHARDS set — launching ONLY shards: ${ONLY_SHARDS}"
fi

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard r953+r954+r955 Combined Corpus Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards (LPT-balanced by measured EC2 scan wall time)"
echo "  Instance: ${INSTANCE_TYPE} (ARM64 Graviton3, ${WORKERS} workers)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (4hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~3-6hr (2x r953-only baseline)"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  echo "  MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC}  *** BASELINE GATE — NOT a scoring run ***"
fi
echo "  MG_SCAN_PHASE_TIMING=${SCAN_PHASE_TIMING}"
echo "  MG_TS_SSA_PROJECT_PARALLEL=${TS_SSA_PROJECT_PARALLEL:-auto}"
echo "================================================================"
echo ""

# A real launch first renders every selected payload in a no-AWS subprocess.
# This guarantees EC2's 16 KiB user-data limit before S3 marker quarantine or
# any instance creation. Validation-only mode exits after rendering, so it
# cannot recurse and no externally supplied sentinel can bypass the preflight.
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo ">>> Rendering all selected user-data payloads before AWS preflight..."
  MG_VALIDATE_USER_DATA_ONLY=1 MG_SCAN_ATTEMPT_ID="$ATTEMPT_ID" \
    bash "$0" "$ROUND" || {
      echo "ERROR: user-data preflight failed; no AWS state was changed." >&2
      exit 2
    }
fi

# ──────────────────────────────────────────────────────────────────
# AWS prerequisites
# ──────────────────────────────────────────────────────────────────
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
  VPC_ID="validation-only"
  SG_ID="validation-no-ingress"
  PROFILE_ARN="arn:aws:iam::000000000000:instance-profile/validation-only"
  echo "AWS preflight skipped (MG_VALIDATE_USER_DATA_ONLY=1)."
else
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

SECURITY_GROUP_NAME="metricguard-benchmark-no-ingress"
SG_ID=$(aws ec2 describe-security-groups \
  --region "$REGION" \
  --filters "Name=group-name,Values=$SECURITY_GROUP_NAME" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' \
  --output text 2>/dev/null)

if [ "$SG_ID" = "None" ] || [ -z "$SG_ID" ]; then
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    SG_ID="validation-no-ingress"
    echo "Security group preflight: would create $SECURITY_GROUP_NAME with no ingress"
  else
    echo "Creating no-ingress security group in VPC $VPC_ID..."
    SG_ID=$(aws ec2 create-security-group \
      --group-name "$SECURITY_GROUP_NAME" \
      --description "MetricGuard benchmark egress only - no inbound access" \
      --vpc-id "$VPC_ID" \
      --region "$REGION" \
      --query 'GroupId' --output text)
  fi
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
fi

# ──────────────────────────────────────────────────────────────────
# Launch shards
# ──────────────────────────────────────────────────────────────────
declare -a INSTANCE_IDS
declare -a INSTANCE_SHARDS
declare -a FAILED_SHARDS
declare -a RECOVERY_PRIOR_ATTEMPTS
declare -a USER_DATA_WARNING_ROWS
USER_DATA_WARNING_ROWS=()

if [ -n "$USER_DATA_REPORT" ]; then
  printf 'round_id\tengine_sha\tattempt_id\tshard\trepo_count\tbytes\tlimit_bytes\twarning_threshold_bytes\tpercent\tstatus\n' \
    > "$USER_DATA_REPORT" || {
      echo "ERROR: cannot initialize user-data report: $USER_DATA_REPORT" >&2
      exit 2
    }
fi

# MG_ONLY_SHARDS was normalized and validated before AWS preflight above.

shard_map_sha() {
  _map_shard="$1"
  _map_idx=$(( _map_shard - 1 ))
  for _map_member in ${SHARD_MEMBERS[$_map_idx]}; do
    printf '%s\n' "${REPOS[$_map_member]}"
  done | shasum -a 256 | awk '{print $1}'
}

# Resolve every selected S3 target before launching the first instance. A
# collision on a later shard must not be discovered after earlier shards have
# already started. Recovery removes only terminal markers here; the old reports
# remain available until a complete healthy replacement clears the prefix.
if [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  if [ -z "${ONLY_SHARDS}" ]; then
    # `aws s3 ls` exits 1 for a valid, empty/non-existent prefix on current
    # AWS CLI builds.  Use the low-level API so an empty fresh target is a
    # successful zero while permission/network errors still fail closed.
    _round_objects=$(aws s3api list-objects-v2 \
      --bucket "$S3_BUCKET_NAME" \
      --prefix "${ROUND}/" \
      --max-keys 1 \
      --region "$REGION" \
      --query 'KeyCount' \
      --output text 2>&1)
    _round_s3_rc=$?
    if [ "$_round_s3_rc" -ne 0 ] || ! [[ "$_round_objects" =~ ^[0-9]+$ ]]; then
      echo "ERROR: unable to verify fresh S3 target ${S3_BUCKET}/${ROUND}/: ${_round_objects}" >&2
      exit 2
    fi
    if [ "${_round_objects}" -ne 0 ]; then
      echo "ERROR: fresh-run round root is not empty: ${S3_BUCKET}/${ROUND}/" >&2
      echo "Choose a fresh round name; recovery must use explicit MG_ONLY_SHARDS." >&2
      exit 2
    fi
  fi
  for _preflight_shard in $(seq 1 "$NUM_SHARDS"); do
    if [ -n "${ONLY_SHARDS}" ]; then
      _preflight_want=0
      for _selected_shard in ${ONLY_SHARDS}; do
        [ "${_selected_shard}" = "${_preflight_shard}" ] && _preflight_want=1 && break
      done
      [ "${_preflight_want}" = "1" ] || continue
    fi
    _preflight_prefix="${S3_BUCKET}/${ROUND}/shard-S${_preflight_shard}"
    _expected_map_sha=$(shard_map_sha "$_preflight_shard")
    _expected_count=0
    for _preflight_member in ${SHARD_MEMBERS[$((_preflight_shard - 1))]}; do
      _expected_count=$(( _expected_count + 1 ))
    done
    if [ -z "${ONLY_SHARDS}" ]; then
      _existing_objects=$(aws s3api list-objects-v2 \
        --bucket "$S3_BUCKET_NAME" \
        --prefix "${ROUND}/shard-S${_preflight_shard}/" \
        --max-keys 1 \
        --region "$REGION" \
        --query 'KeyCount' \
        --output text 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ] || ! [[ "$_existing_objects" =~ ^[0-9]+$ ]]; then
        echo "ERROR: unable to verify fresh S3 target ${_preflight_prefix}/: ${_existing_objects}" >&2
        exit 2
      fi
      if [ "${_existing_objects}" -ne 0 ]; then
        echo "ERROR: fresh-run target is not empty: ${_preflight_prefix}/" >&2
        echo "Choose a fresh round name; recovery must use explicit MG_ONLY_SHARDS." >&2
        exit 2
      fi
    else
      _launch_listing=$(aws s3 ls "${_preflight_prefix}/_LAUNCH" --region "$REGION" 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ] || [ -z "$_launch_listing" ]; then
        echo "ERROR: recovery requires an authoritative ${_preflight_prefix}/_LAUNCH manifest." >&2
        [ -n "$_launch_listing" ] && echo "${_launch_listing}" >&2
        exit 2
      fi
      _launch_body=$(aws s3 cp "${_preflight_prefix}/_LAUNCH" - --region "$REGION" 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ]; then
        echo "ERROR: unable to read ${_preflight_prefix}/_LAUNCH: ${_launch_body}" >&2
        exit 2
      fi
      for _required_identity in \
        "round=${ROUND}" \
        "shard=S${_preflight_shard}" \
        "expected=${_expected_count}" \
        "engine=${BRANCH}" \
        "map=${_expected_map_sha}"; do
        case " $_launch_body " in
          *" ${_required_identity} "*) ;;
          *) echo "ERROR: recovery _LAUNCH identity mismatch (${_required_identity}): $_launch_body" >&2; exit 2 ;;
        esac
      done
      _launch_attempt=$(printf '%s\n' "$_launch_body" | sed -n 's/.* attempt=\([^ ]*\).*/\1/p')
      if [ -z "$_launch_attempt" ]; then
        echo "ERROR: recovery _LAUNCH is missing its attempt identity: $_launch_body" >&2
        exit 2
      fi
      if [ "$ATTEMPT_ID" = "$_launch_attempt" ]; then
        echo "ERROR: recovery attempt ID must differ from prior attempt ${_launch_attempt}." >&2
        exit 2
      fi
      RECOVERY_PRIOR_ATTEMPTS[$_preflight_shard]="$_launch_attempt"
      _done_listing=$(aws s3 ls "${_preflight_prefix}/_DONE" --region "$REGION" 2>&1)
      _s3_rc=$?
      # `aws s3 ls <missing key>` exits 1 with EMPTY output — that is the
      # normal "shard did not complete" recovery precondition, not an
      # inspection failure. Only a non-zero exit WITH diagnostic output
      # (auth/network/API errors print to stderr) is fatal.
      if [ "$_s3_rc" -ne 0 ] && [ -n "$_done_listing" ]; then
        echo "ERROR: unable to inspect ${_preflight_prefix}/_DONE: ${_done_listing}" >&2
        exit 2
      fi
      if [ -n "$_done_listing" ]; then
        echo "ERROR: shard S${_preflight_shard} is already COMPLETE; choose a fresh round to rerun it." >&2
        exit 2
      fi
      _failed_listing=$(aws s3 ls "${_preflight_prefix}/_FAILED" --region "$REGION" 2>&1)
      _s3_rc=$?
      # Same missing-key semantics as the _DONE probe above.
      if [ "$_s3_rc" -ne 0 ] && [ -n "$_failed_listing" ]; then
        echo "ERROR: unable to inspect ${_preflight_prefix}/_FAILED: ${_failed_listing}" >&2
        exit 2
      fi
      if [ -z "$_failed_listing" ]; then
        echo "ERROR: recovery requires a terminal ${_preflight_prefix}/_FAILED marker." >&2
        exit 2
      fi
      if [ -n "$_failed_listing" ]; then
        _failed_body=$(aws s3 cp "${_preflight_prefix}/_FAILED" - --region "$REGION" 2>&1)
        _s3_rc=$?
        if [ "$_s3_rc" -ne 0 ]; then
          echo "ERROR: unable to read ${_preflight_prefix}/_FAILED: ${_failed_body}" >&2
          exit 2
        fi
        case " $_failed_body " in
          *" requested_engine=${BRANCH} "*|*" engine=${BRANCH} "*) ;;
          *) echo "ERROR: recovery engine does not match existing _FAILED: $_failed_body" >&2; exit 2 ;;
        esac
        case " $_failed_body " in
          *" map=${_expected_map_sha} "*) ;;
          *) echo "ERROR: recovery shard map does not match existing _FAILED: $_failed_body" >&2; exit 2 ;;
        esac
        case " $_failed_body " in
          *" attempt=${_launch_attempt} "*) ;;
          *) echo "ERROR: recovery attempt does not match existing _FAILED: $_failed_body" >&2; exit 2 ;;
        esac
      fi
      _live_prior=$(aws ec2 describe-instances --region "$REGION" \
        --filters \
          "Name=tag:Round,Values=${ROUND}" \
          "Name=tag:Shard,Values=S${_preflight_shard}" \
          "Name=tag:Attempt,Values=${_launch_attempt}" \
          "Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down" \
        --query 'Reservations[].Instances[].InstanceId' --output text 2>&1)
      _s3_rc=$?
      if [ "$_s3_rc" -ne 0 ]; then
        echo "ERROR: unable to verify prior recovery attempt is terminal: ${_live_prior}" >&2
        exit 2
      fi
      if [ -n "$_live_prior" ] && [ "$_live_prior" != "None" ]; then
        echo "ERROR: prior attempt ${_launch_attempt} is still live (${_live_prior}); recovery refused." >&2
        exit 2
      fi
    fi
  done
fi

for SHARD in $(seq 1 $NUM_SHARDS); do
  if [ -n "${ONLY_SHARDS}" ]; then
    _want=0
    for _s in ${ONLY_SHARDS}; do [ "${_s}" = "${SHARD}" ] && _want=1 && break; done
    [ "${_want}" = "1" ] || continue
  fi
  idx=$(( SHARD - 1 ))
  SHARD_MEMBER_IDX="${SHARD_MEMBERS[$idx]}"
  SHARD_COUNT=0
  SHARD_REPO_LIST=""
  SHARD_PIN_LIST=""
  for i in ${SHARD_MEMBER_IDX}; do
    SHARD_REPO_LIST="${SHARD_REPO_LIST}  \"${REPOS[$i]}\""$'\n'
    SHARD_COUNT=$(( SHARD_COUNT + 1 ))
    # Carry only THIS shard's pins into its UserData (the 16 KB cap is per
    # instance). Match on the bare basename and on the org-prefixed form, since
    # the collision rename happens shard-side.
    if [ -n "${REPO_PIN_LINES}" ]; then
      _bn="$(basename "${REPOS[$i]}" .git)"
      _org="$(printf '%s\n' "${REPOS[$i]}" | sed -E 's|.*github\.com/([^/]+)/.*|\1|')"
      _hit="$(printf '%s\n' "${REPO_PIN_LINES}" | awk -v a="${_bn}" -v b="${_org}-${_bn}" '$1==a || $1==b')"
      [ -n "${_hit}" ] && SHARD_PIN_LIST="${SHARD_PIN_LIST}${_hit}"$'\n'
    fi
  done

  echo "Shard S${SHARD}: ${SHARD_COUNT} repos (~${SHARD_EST_MIN[$idx]:-?}m est scan)"
  SHARD_MAP_SHA=$(shard_map_sha "$SHARD")

  # UserData notes (kept OUT of the heredoc: every byte inside it counts
  # against EC2's 16384-byte UserData limit, and the shard runs at ~99% of it):
  #  * rolling wrapper log — the scan security group intentionally has no
  #    ingress, so a rolling copy of the wrapper log is published to S3 for VS
  #    Code tasks to tail without opening SSH; the terminal path later replaces
  #    it with the final log.
  #  * bootstrap FIRST, manifest SECOND (why: mg_create_source_manifest).
  #  * the content-integrity gate is warn-only (why: the script's docstring).
  #  * clone pins (MG_REPO_PINS_FILE) are applied in the clone loop before the
  #    SHA capture, and fail the shard rather than fall through to branch HEAD.
  USER_DATA=$(cat << USERDATA_EOF
#!/bin/bash
exec > /var/log/metricguard-shard-S${SHARD}-active.log 2>&1
set -euo pipefail
set -x

ACTIVE_SHARD_PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
export REGION="${REGION}"
EXPECTED_MAP_SHA="${SHARD_MAP_SHA}"
ATTEMPT_ID="${ATTEMPT_ID}"
FAILURE_REASON="bootstrap_or_upload_failure"
PROVENANCE_EXIT_PREFIX="\${ACTIVE_SHARD_PREFIX}/attempt-${ATTEMPT_ID}-failed"
export MG_SCAN_ROUND="${ROUND}"
export MG_SCAN_SHARD_ID="S${SHARD}"
export MG_SCAN_ATTEMPT_ID="${ATTEMPT_ID}"
export MG_SCAN_REQUESTED_ENGINE="${BRANCH}"
export MG_SCAN_SHARD_MAP_SHA256="${SHARD_MAP_SHA}"
printf '{"schema_version":"metricguard.shard_provenance.v1","engine":{"requested_revision":"%s","revision":null},"rules":{"content_root":null},"source_manifest":{"status":"not_created"},"artifact":{"status":"diagnostic-only","completion_status":"in_progress","shard_id":"%s","attempt_id":"%s","round_id":"%s","shard_map_sha256":"%s"}}\n' \
  "${BRANCH}" "S${SHARD}" "${ATTEMPT_ID}" "${ROUND}" "${SHARD_MAP_SHA}" \
  > /tmp/shard_provenance.json
active_shard_exit() {
  _exit_rc=\$?
  trap - EXIT
  [ "\$_exit_rc" -ne 0 ] || return
  set +e
  kill "\${WATCHDOG_PID:-}" 2>/dev/null || true
  kill "\${LIVE_LOG_UPLOAD_PID:-}" 2>/dev/null || true
  wait "\${LIVE_LOG_UPLOAD_PID:-}" 2>/dev/null || true
  _exit_engine="\${HEAD_SHA:-unverified}"
  _exit_map="\${EXPECTED_MAP_SHA}"
  _exit_prefix="\${PROVENANCE_EXIT_PREFIX:-\${ACTIVE_SHARD_PREFIX}}"
  printf 'SHARD_S${SHARD}_FAILED reason=%s exit=%s expected=${SHARD_COUNT} requested_engine=${BRANCH} engine=%s map=%s attempt=${ATTEMPT_ID}\n' \
    "\$FAILURE_REASON" "\$_exit_rc" "\$_exit_engine" "\$_exit_map" > /tmp/shard_failed
  if declare -F mg_publish_provenance_sidecars >/dev/null 2>&1; then
    if [ -d "\${REPORT_DIR:-}" ] && find "\${REPORT_DIR}" -maxdepth 1 -name 'mg_*.json' -print -quit 2>/dev/null | grep -q .; then
      mg_finalize_report_provenance "\${REPORT_DIR}" diagnostic-only failed || true
    fi
    mg_publish_provenance_sidecars "\$_exit_prefix" diagnostic-only failed || true
  else
    aws s3 cp /tmp/shard_provenance.json "\${_exit_prefix}/shard_provenance.json" --region ${REGION} || true
  fi
  aws s3 cp /var/log/metricguard-shard-S${SHARD}-active.log \
    "\${ACTIVE_SHARD_PREFIX}/shard-S${SHARD}.log" --region ${REGION} || true
  aws s3 cp /tmp/shard_failed "\${_exit_prefix}/_FAILED" --region ${REGION} || true
  aws s3 cp /tmp/shard_failed "\${ACTIVE_SHARD_PREFIX}/_FAILED" --region ${REGION} || true
  shutdown -h now || true
}
trap active_shard_exit EXIT

( set +x
  while true; do
    aws s3 cp /var/log/metricguard-shard-S${SHARD}-active.log \
      "\${ACTIVE_SHARD_PREFIX}/shard-S${SHARD}.live.log" \
      --region ${REGION} --only-show-errors >/dev/null 2>&1 || true
    sleep 10
  done ) &
LIVE_LOG_UPLOAD_PID=\$!

( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 )); touch /tmp/mg_watchdog_fired; printf 'FAILED reason=watchdog_timeout exit=124 requested_engine=${BRANCH} map=${SHARD_MAP_SHA} attempt=${ATTEMPT_ID}\n' >/tmp/shard_failed; if [ -r /opt/MetricGuard/scripts/ec2/provenance_upload.sh ]; then bash /opt/MetricGuard/scripts/ec2/provenance_upload.sh publish-sidecars "\${PROVENANCE_EXIT_PREFIX}" diagnostic-only failed || true; else aws s3 cp /tmp/shard_provenance.json "\${PROVENANCE_EXIT_PREFIX}/shard_provenance.json" --region ${REGION} || true; fi; aws s3 cp /tmp/shard_failed "\${PROVENANCE_EXIT_PREFIX}/_FAILED" --region ${REGION} || true; aws s3 cp /tmp/shard_failed "\${ACTIVE_SHARD_PREFIX}/_FAILED" --region ${REGION} || true; /sbin/shutdown -h now || true; sleep 120; halt -f ) &
WATCHDOG_PID=\$!

echo "=== MetricGuard ${ROUND} — r953+r954+r955 Combined Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "=== Watchdog armed: hard ${INSTANCE_MAX_MINUTES}m deadline ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"

dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true
echo "=== dnf/yum install done ==="

curl -sSL https://go.dev/dl/go1.26.1.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
echo "Go: \$(go version)"

curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true
export DOTNET_ROOT=/usr/share/dotnet

REGION="us-east-1"
set +x
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
echo "=== cloning pinned MetricGuard commit ${BRANCH} ==="
git clone \\
  -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \\
  "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
git checkout --detach "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
HEAD_SHA=\$(git rev-parse HEAD)
HEAD_SHA_NORMALIZED=\$(printf '%s' "\$HEAD_SHA" | tr 'A-F' 'a-f')
if [ "\$HEAD_SHA_NORMALIZED" != "${BRANCH}" ]; then
  echo "ERROR: checked-out HEAD \$HEAD_SHA does not match pinned commit ${BRANCH}"
  exit 1
fi
echo "=== MetricGuard HEAD verified at \${HEAD_SHA} ==="
export MG_ENGINE_COMMIT="\${HEAD_SHA}"
source /opt/MetricGuard/scripts/ec2/provenance_upload.sh
unset GH_TOKEN GH_AUTH
set -x

[ "\$(pwd)" = "/opt/MetricGuard" ] || { echo "ERROR: expected CWD=/opt/MetricGuard, got \$(pwd) — venv path will be wrong"; exit 1; }

python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .
echo "=== pip install done ==="

/opt/MetricGuard/scripts/ec2/build_ec2_ssa_engines.sh
MG_RULE_REVISION=\$(python3 -c 'from metricguard.core.rulepack import get_active_rules_snapshot; print(get_active_rules_snapshot().content_root)')
export MG_RULE_REVISION

export FORCE_COLOR=1 MG_FORCE_ENTERPRISE=1
unset MG_RAW_JSON
unset MG_NO_DEV_JSON
export MG_JAVA_AUTO_RESOLVE_DEPS=${MG_JAVA_AUTO_RESOLVE_DEPS:-1}
export MG_CS_AUTO_RESTORE_DEPS=${MG_CS_AUTO_RESTORE_DEPS:-1}
echo "=== Engine ready: \$(metricguard --version) ==="

if [ -n "${MG_M2_S3_CACHE:-}" ]; then
  echo "=== Warming ~/.m2 from ${MG_M2_S3_CACHE:-} ==="
  mkdir -p /home/ec2-user/.m2/repository
  timeout 900 aws s3 sync "${MG_M2_S3_CACHE:-}" /home/ec2-user/.m2/repository \
    --size-only --region ${REGION} --quiet || echo "WARN: m2 warm sync failed (continuing cold)"
  chown -R ec2-user:ec2-user /home/ec2-user/.m2
fi

SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="${COLLISION_NAMES}"
REPO_PINS="${SHARD_PIN_LIST}"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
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
  pin=\$(printf '%s\n' "\$REPO_PINS" | awk -v n="\$name" '\$1==n {print \$2; exit}')
  if [ -n "\$pin" ]; then
    if [ ! -d "\$dest/.git" ]; then
      echo "ERROR: pin requested for \$name but the clone is absent"; exit 1
    fi
    echo "[PIN] \$name -> \$pin"
    if ! git -C "\$dest" fetch --depth 1 origin "\$pin" 2>/dev/null; then
      echo "[PIN] shallow fetch missed \$pin; unshallowing \$name"
      git -C "\$dest" fetch --unshallow 2>/dev/null || git -C "\$dest" fetch --all || true
    fi
    git -C "\$dest" checkout --detach "\$pin" \
      || { echo "ERROR: \$name cannot check out pinned commit \$pin"; exit 1; }
    got=\$(git -C "\$dest" rev-parse HEAD)
    [ "\$got" = "\$pin" ] || { echo "ERROR: \$name HEAD \$got != pin \$pin"; exit 1; }
  fi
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

SUBMOD_REC=/tmp/mg_submodules.json
bash /opt/MetricGuard/scripts/ec2/bootstrap_ssa_build_dependencies.sh "\$REPOS_DIR" \
  "\$SUBMOD_REC" \
  || { echo "ERROR: required SSA build dependency bootstrap failed"; exit 1; }

export MG_SOURCE_MANIFEST_ID="${ROUND}/S${SHARD}/${ATTEMPT_ID}/source_manifest.json"
mg_create_source_manifest \
  "\$SHAS_FILE" /tmp/source_manifest.json "\$REPOS_DIR" "\$MG_SOURCE_MANIFEST_ID" \
  "\$SUBMOD_REC"
chown -R ec2-user:ec2-user /opt/MetricGuard

set +x
ACT_STATUS=secret_fetch_failed
aws secretsmanager get-secret-value --region ${REGION} \
  --secret-id metricguard/prelaunch-smoke-prod \
  --query SecretString --output text 2>/dev/null \
  | python3 -c 'import sys,json;print(json.load(sys.stdin).get("enterprise_license_key",""))' \
  > /home/ec2-user/.mg_ent_key 2>/dev/null || true
chown ec2-user:ec2-user /home/ec2-user/.mg_ent_key 2>/dev/null || true
chmod 600 /home/ec2-user/.mg_ent_key 2>/dev/null || true
if [ -s /home/ec2-user/.mg_ent_key ]; then
  if su - ec2-user -c 'cd /opt/MetricGuard && source .venv/bin/activate && metricguard activate < ~/.mg_ent_key' > /tmp/mg_activate.log 2>&1; then
    ACT_STATUS=activated
  else
    ACT_STATUS=activate_failed
  fi
fi
if [ "${MG_EC2_UPLOAD:-0}" != "1" ]; then rm -f /home/ec2-user/.mg_ent_key; fi
MG_LIC_ENV="MG_FORCE_ENTERPRISE=1"
if [ "\$ACT_STATUS" = "activated" ]; then MG_LIC_ENV=""; fi
printf '{"shard":"S${SHARD}","round":"${ROUND}","activation_status":"%s","licensed_run":%s}\n' \
  "\$ACT_STATUS" "\$([ "\$ACT_STATUS" = "activated" ] && echo true || echo false)" \
  > /tmp/mg_activation_status.json
mg_write_shard_provenance diagnostic-only in_progress
echo "=== Enterprise activation: \$ACT_STATUS (fallback env: '\$MG_LIC_ENV') ==="
tail -3 /tmp/mg_activate.log 2>/dev/null | grep -vi 'key' || true
set -x

echo "=== Starting r953+r954+r955 Combined shard S${SHARD} scan ==="
set +e
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:/usr/share/dotnet:\$PATH DOTNET_ROOT=/usr/share/dotnet GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 FORCE_TERMINAL=1 TERM=xterm-256color TZ=Asia/Jerusalem MG_JAVA_AUTO_RESOLVE_DEPS=${MG_JAVA_AUTO_RESOLVE_DEPS:-1} MG_JAVA_MAVEN_TIMEOUT=2400 MG_CS_AUTO_RESTORE_DEPS=${MG_CS_AUTO_RESTORE_DEPS:-1} MG_EC2_UPLOAD=${MG_EC2_UPLOAD:-0} MG_SEMGREP_EXPERIMENTAL=${MG_SEMGREP_EXPERIMENTAL:-0} MG_GO_CLOSED_SET_INDEX=${MG_GO_CLOSED_SET_INDEX:-1} MG_GO_TRACE_PARALLEL=${MG_GO_TRACE_PARALLEL:-0} MG_COFIRE_TIE_DEBUG=${MG_COFIRE_TIE_DEBUG:-1} MG_SCAN_TASK_SLOW_FILE=/opt/MetricGuard/scan_task_slow_census.jsonl MG_SEMGREP_FILE_BUDGET_S=${MG_SEMGREP_FILE_BUDGET_S:-300} MG_TS_SSA_PROJECT_PARALLEL=${TS_SSA_PROJECT_PARALLEL} && ${V8_ENV_PREFIX}\${MG_LIC_ENV} MG_INTERNAL_SCAN_TIMING=1 MG_SCAN_PHASE_TIMING=${SCAN_PHASE_TIMING} MG_SCAN_ROUND=${ROUND} MG_SCAN_SHARD_ID=S${SHARD} MG_SCAN_ATTEMPT_ID=${ATTEMPT_ID} MG_SCAN_COMPLETION_STATUS=in_progress MG_REPORT_ARTIFACT_STATUS=diagnostic-only MG_SOURCE_MANIFEST_PATH=/tmp/source_manifest.json MG_SOURCE_MANIFEST_ID=\${MG_SOURCE_MANIFEST_ID} MG_ENGINE_COMMIT=\${HEAD_SHA} MG_RULE_REVISION=\${MG_RULE_REVISION} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -q -e -f -c 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
set -e
echo "=== Scan exit: \${SCAN_EXIT} ==="

REPORT_DIR="/opt/MetricGuard/Reports/oss_${ROUND}"
REPORT_COUNT=\$(find \${REPORT_DIR} -maxdepth 1 -name 'mg_*_executive.md' 2>/dev/null | wc -l)
set +e
SSA_HEALTH_RESULT=\$(python3 scripts/ec2/validate_ts_ssa_shard_health.py \
  "\${REPORT_DIR}" "${SHARD_COUNT}")
SSA_HEALTH_EXIT=\$?
set -e
echo "=== Reports: executive=\${REPORT_COUNT} expected=${SHARD_COUNT} ==="
echo "=== SSA health: \${SSA_HEALTH_RESULT} ==="
printf '%s\n' "\${SSA_HEALTH_RESULT}" >/tmp/ssa_health.txt

echo "### SOURCE ATTRIBUTION (warn-only) ###"
set +e
python3 scripts/ec2/assert_report_source_attribution.py \
  "\${REPORT_DIR}" "\$REPOS_DIR" --warn-only 2>&1
echo "### SOURCE ATTRIBUTION exit=\$? ###"
set -e

SHARD_PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
FAILURE_PREFIX="\${SHARD_PREFIX}/attempt-${ATTEMPT_ID}-failed"
PROVENANCE_EXIT_PREFIX="\${FAILURE_PREFIX}"
SHARD_SUCCESS=0
if [ "\${SCAN_EXIT}" -eq 0 ] && \
   [ "\${REPORT_COUNT}" -eq "${SHARD_COUNT}" ] && \
   [ "\${SSA_HEALTH_EXIT}" -eq 0 ]; then
  SHARD_SUCCESS=1
fi

if [ "\${SHARD_SUCCESS}" -eq 1 ]; then
  kill "\${WATCHDOG_PID}" 2>/dev/null || true
  wait "\${WATCHDOG_PID}" 2>/dev/null || true
  kill "\${LIVE_LOG_UPLOAD_PID}" 2>/dev/null || true
  wait "\${LIVE_LOG_UPLOAD_PID}" 2>/dev/null || true
  [ ! -e /tmp/mg_watchdog_fired ] || { FAILURE_REASON="watchdog_timeout"; exit 124; }
  aws s3 rm "\${SHARD_PREFIX}/" --recursive --exclude '*_LAUNCH' --region ${REGION} || exit 1
  mg_finalize_report_provenance "\${REPORT_DIR}" canonical completed || {
    FAILURE_REASON="canonical_provenance_finalization_failed"
    exit 1
  }
  aws s3 cp /tmp/repo_shas.json "\${SHARD_PREFIX}/repo_shas.json" --region ${REGION} || exit 1
  mg_publish_provenance_sidecars "\${SHARD_PREFIX}" canonical completed \
    "\${SHARD_PREFIX}/ssa_build_provenance.json" || {
    FAILURE_REASON="canonical_provenance_upload_failed"
    exit 1
  }
  aws s3 sync "\${REPORT_DIR}/" "\${SHARD_PREFIX}/" --exclude "oss_round*/*" --region ${REGION} || exit 1
  printf 'SHARD_S${SHARD}_COMPLETE reports=%s expected=${SHARD_COUNT} ssa_health=healthy engine=%s map=${SHARD_MAP_SHA} attempt=${ATTEMPT_ID}\n' \
    "\${REPORT_COUNT}" "\${HEAD_SHA}" > /tmp/shard_done
else
  mg_publish_failed_attempt "\${REPORT_DIR}" "\${FAILURE_PREFIX}" \
    "\${FAILURE_PREFIX}/reports/" || {
    FAILURE_REASON="failed_attempt_publication_failed"
    exit 1
  }
  FAILURE_REASON="scan_or_ssa_health_failed reports=\${REPORT_COUNT} exit=\${SCAN_EXIT} ssa_health=\${SSA_HEALTH_RESULT}"
  exit 1
fi
aws s3 cp /var/log/metricguard-shard-S${SHARD}-active.log "\${SHARD_PREFIX}/shard-S${SHARD}.log" --region ${REGION} || true
if [ -f /opt/MetricGuard/scan_task_slow_census.jsonl ]; then
  aws s3 cp /opt/MetricGuard/scan_task_slow_census.jsonl "\${SHARD_PREFIX}/scan_task_slow_census.jsonl" --region ${REGION} || true
fi
if [ -n "${MG_M2_S3_CACHE:-}" ] && [ -d /home/ec2-user/.m2/repository ]; then
  timeout 900 aws s3 sync /home/ec2-user/.m2/repository "${MG_M2_S3_CACHE:-}" \
    --size-only --region ${REGION} --quiet || echo "WARN: m2 cache sync-back failed"
fi
aws s3 cp /tmp/shard_done "\${SHARD_PREFIX}/_DONE" --region ${REGION} || exit 1

echo "=== r953+r954+r955 Combined Shard S${SHARD} finished success=\${SHARD_SUCCESS} — shutting down ==="
trap - EXIT
shutdown -h now
USERDATA_EOF
)

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes"
  USER_DATA_PERCENT=$(awk -v bytes="$USER_DATA_BYTES" -v limit="$USER_DATA_LIMIT_BYTES" \
    'BEGIN { printf "%.2f", (100 * bytes) / limit }')
  USER_DATA_STATUS="OK"
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_LIMIT_BYTES" ]; then
    USER_DATA_STATUS="OVER_LIMIT"
  elif [ "$USER_DATA_BYTES" -ge "$USER_DATA_WARNING_BYTES" ]; then
    USER_DATA_STATUS="WARN"
  fi
  if [ -n "$USER_DATA_REPORT" ]; then
    printf '%s\t%s\t%s\tS%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$ROUND" "$BRANCH" "$ATTEMPT_ID" "$SHARD" "$SHARD_COUNT" \
      "$USER_DATA_BYTES" "$USER_DATA_LIMIT_BYTES" "$USER_DATA_WARNING_BYTES" \
      "$USER_DATA_PERCENT" "$USER_DATA_STATUS" >> "$USER_DATA_REPORT" || {
        echo "ERROR: cannot append to user-data report: $USER_DATA_REPORT" >&2
        exit 2
      }
  fi
  if [ "$USER_DATA_STATUS" = "OVER_LIMIT" ]; then
    echo "ERROR: shard S${SHARD} user data exceeds EC2's ${USER_DATA_LIMIT_BYTES}-byte limit" >&2
    exit 2
  elif [ "$USER_DATA_STATUS" = "WARN" ]; then
    printf 'WARNING: shard S%s user data uses %s/%s bytes (>= %s%% warning threshold at %s bytes)\n' \
      "$SHARD" "$USER_DATA_BYTES" "$USER_DATA_LIMIT_BYTES" \
      "$USER_DATA_WARNING_PERCENT" "$USER_DATA_WARNING_BYTES" >&2
    USER_DATA_WARNING_ROWS+=("S${SHARD}=${USER_DATA_BYTES}")
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    continue
  fi

  SHARD_S3_PREFIX="${S3_BUCKET}/${ROUND}/shard-S${SHARD}"
  PRIOR_ATTEMPT="${RECOVERY_PRIOR_ATTEMPTS[$SHARD]:-}"
  if [ -n "$PRIOR_ATTEMPT" ]; then
    aws s3 cp "${SHARD_S3_PREFIX}/_FAILED" \
      "${SHARD_S3_PREFIX}/attempt-${PRIOR_ATTEMPT}-failed/_FAILED" \
      --region "$REGION" >/dev/null || {
        echo "ERROR: failed to preserve prior S${SHARD} terminal evidence." >&2
        exit 2
      }
  fi
  printf 'LAUNCH round=%s shard=S%s expected=%s engine=%s map=%s attempt=%s\n' \
    "$ROUND" "$SHARD" "$SHARD_COUNT" "$BRANCH" "$SHARD_MAP_SHA" "$ATTEMPT_ID" \
    | aws s3 cp - "${SHARD_S3_PREFIX}/_LAUNCH" --region "$REGION" >/dev/null || {
      echo "ERROR: failed to publish ${SHARD_S3_PREFIX}/_LAUNCH; shard not launched." >&2
      exit 2
    }
  if [ -n "$PRIOR_ATTEMPT" ]; then
    aws s3 rm "${SHARD_S3_PREFIX}/_FAILED" --region "$REGION" >/dev/null || {
      echo "ERROR: failed to quarantine prior S${SHARD} terminal marker." >&2
      exit 2
    }
    PRIOR_FAILED_LEFT=$(aws s3 ls "${SHARD_S3_PREFIX}/_FAILED" --region "$REGION" 2>&1)
    PRIOR_FAILED_RC=$?
    # Missing key after the rm is SUCCESS (aws s3 ls exits 1, empty output).
    # Fatal only when the marker is still listed, or the probe errored with
    # diagnostic output.
    if [ -n "$PRIOR_FAILED_LEFT" ]; then
      echo "ERROR: prior S${SHARD} terminal marker remains after quarantine." >&2
      exit 2
    fi
  fi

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
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400,\"Encrypted\":true}}]" \
    --metadata-options "HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=2" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-combined-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Shard,Value=S${SHARD}},{Key=Attempt,Value=${ATTEMPT_ID}},{Key=Wave,Value=combined-r953-r954-r955}]" \
    --query 'Instances[0].InstanceId' \
    --output text 2>&1)

  if echo "$INSTANCE_ID" | grep -q "^i-"; then
    INSTANCE_IDS+=("$INSTANCE_ID")
    INSTANCE_SHARDS+=("$SHARD")
    echo "  Launched: $INSTANCE_ID"
  else
    echo "  FAILED S${SHARD}: $INSTANCE_ID"
    printf 'SHARD_S%s_FAILED reason=instance_launch_failed exit=2 expected=%s requested_engine=%s engine=unverified map=%s attempt=%s\n' \
      "$SHARD" "$SHARD_COUNT" "$BRANCH" "$SHARD_MAP_SHA" "$ATTEMPT_ID" \
      | aws s3 cp - "${SHARD_S3_PREFIX}/_FAILED" --region "$REGION" >/dev/null || \
        echo "ERROR: also failed to publish ${SHARD_S3_PREFIX}/_FAILED" >&2
    FAILED_SHARDS+=("$SHARD")
  fi

  sleep 2  # stagger to avoid clone storms
done

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  if [ "${#USER_DATA_WARNING_ROWS[@]}" -gt 0 ]; then
    printf 'WARNING: USER-DATA HEADROOM SUMMARY: %s shard(s) at or above %s%% of %s bytes:\n' \
      "${#USER_DATA_WARNING_ROWS[@]}" "$USER_DATA_WARNING_PERCENT" \
      "$USER_DATA_LIMIT_BYTES" >&2
    for _warning_row in "${USER_DATA_WARNING_ROWS[@]}"; do
      printf 'WARNING:   %s bytes\n' "${_warning_row/=/: }" >&2
    done
  fi
  echo "All selected shard user-data payloads fit EC2's ${USER_DATA_LIMIT_BYTES}-byte limit."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
LAUNCHED_SHARD_COUNT=${#INSTANCE_IDS[@]}
LAUNCHED_SHARDS="${INSTANCE_SHARDS[*]:-}"

echo "All ${LAUNCHED_SHARD_COUNT}/${NUM_SHARDS} r953+r954+r955 Combined instances launched. Waiting for IPs..."
sleep 15

mkdir -p "${HOME}/.metricguard"
cat > "${HOME}/.metricguard/current_scan" <<SIDECAR_EOF
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=${NUM_SHARDS}
LAUNCHED_SHARDS="${LAUNCHED_SHARDS}"
SIDECAR_EOF
echo "Wrote ${HOME}/.metricguard/current_scan (used by .vscode/tasks.json — Tail All Shards)"

# Cost estimate at ~$0.60/hr spot for c7g.16xlarge × launched shards.
# 5h estimated wall (vs r953-only 3.5h baseline).
HOURLY=$(printf '%.2f' $(echo "${LAUNCHED_SHARD_COUNT} * 0.60" | bc))
TOTAL=$(printf '%.2f' $(echo "${LAUNCHED_SHARD_COUNT} * 0.60 * 5" | bc))
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — r953+r954+r955 Combined (${LAUNCHED_SHARD_COUNT}/${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | ${INSTANCE_TYPE} (ARM64 Graviton3, ${WORKERS} workers)"
if [ -n "${LAUNCHED_SHARDS}" ]; then
  echo "  Launched shards: ${LAUNCHED_SHARDS}"
fi
echo "  Cost: ~\$0.60/hr × ${LAUNCHED_SHARD_COUNT} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (5h est.)"
echo "================================================================"

declare -a SHARD_IPS
if [ "${LAUNCHED_SHARD_COUNT}" -gt 0 ]; then
for i in $(seq 0 $((LAUNCHED_SHARD_COUNT - 1))); do
  SHARD="${INSTANCE_SHARDS[$i]}"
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
fi

echo ""
echo "Tail logs:"
if [ "${LAUNCHED_SHARD_COUNT}" -gt 0 ]; then
for i in $(seq 0 $((LAUNCHED_SHARD_COUNT - 1))); do
  SHARD="${INSTANCE_SHARDS[$i]}"
  echo "  S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-active.log\""
done
fi

echo ""
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Pull reports (public JSON + dev JSON + executive .md + logs):"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --exclude '*_executive.md' --region ${REGION}   # public/dev JSON + logs only"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}                              # everything incl. executive reports"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
if [ ${#FAILED_SHARDS[@]} -gt 0 ]; then
  echo "ERROR: one or more shard instances failed to launch." >&2
  exit 2
fi
