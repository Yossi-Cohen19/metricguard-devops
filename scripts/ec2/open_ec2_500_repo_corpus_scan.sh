#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — R912 New-Corpus Scan (500 repos)
# Source: scripts/more_repos_{2,3,4,5}.txt + scripts/round1_oss_repos.txt
# Selection rationale: Reports/audits/wave900_active_findings/_archive/r911/CORPUS_SELECTION_NOTES.md
# Dedupe vs the 262 active-findings repos: 257 source-file overlaps removed
# Languages: all 22 CLAUDE.md scanner-dispatch languages represented;
#            Go capped at 100 per user directive; lang floor 10/lang
# Uses c7g.16xlarge (64 vCPU, 128GB RAM) — ARM64 Graviton3
# 28 shards × 64 vCPU = 1,792 vCPU total
# Workers: 62 per shard (64 cores, 2 reserved for OS + SSA engines)
# Shard sizes: see SHARD_SIZES below (~18 repos/shard, LPT by strength weight)
# Est. wall time: ~2-4hr (mix of small exporters + huge monorepos)
# Disk: 400GB gp3
# Usage: bash scripts/ec2/open_ec2_500_repo_corpus_scan.sh [round_name]
#
# IMPORTANT — collision rule:
#   This script overwrites ~/.metricguard/current_scan with its own ROUND.
#   Sprint B (open_ec2_active_findings_scan.sh) writes the SAME sidecar.
#   The two scans must NOT run simultaneously. Wait for Sprint B's 28 spots
#   to terminate before launching this. See r911/EC2_TAIL_WIRING_REVIEW.md §5.
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=28
WORKERS=62
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
# R934 Sprint 6 v8 — round name is MANDATORY (matches open_ec2_active_findings_scan.sh
# L31-38). Previous silent default `r912-new-corpus` would orphan-name every shard
# `metricguard-r912-new-corpus-active-S*` on bare launches and bleed spot money
# under that placeholder when a shard hung past `shutdown -h now`. Fail fast.
ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent 'r912-new-corpus' default)." >&2
  echo "  Pass as positional arg OR set MG_SCAN_ROUND, e.g.:" >&2
  echo "    bash $0 r954-new-corpus-\$(date +%Y%m%d-%H%M)" >&2
  echo "    MG_SCAN_ROUND=r954-... bash $0 r954-..." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-main}"   # override with MG_SCAN_BRANCH=<branch-name>|<sha> for non-main scans
SCAN_TIMEOUT=14400             # 4 hours/repo
DISK_SIZE=400                  # 400GB
# R934 Sprint 6 v8 — boot-time hard-deadline watchdog. The ONLY auto-terminate
# path historically was `shutdown -h now` at end of UserData; a hung scan never
# got there and the spot instance ran for days. Armed at BOOT instead so the
# instance self-terminates no matter what wedges. Matches
# open_ec2_active_findings_scan.sh L42-49. Override with MG_INSTANCE_MAX_MINUTES.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-480}"   # 480 min = 8h hard cap

# R934 Sprint 6 v8 Phase 2.5 — V8 demotion-logic gate (engine env, threaded into
# UserData su line). Matches open_ec2_active_findings_scan.sh L51-65. Unset =>
# byte-identical production behaviour (env prefix empty, scan line unchanged).
# NEVER set =0 for a scoring run — only for the v8-emission/v7-classification
# normalized-baseline round consumed by scripts/audit/v8_yield_arithmetic.py.
V8_DEMOTION_LOGIC="${MG_V8_DEMOTION_LOGIC:-}"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  V8_ENV_PREFIX="MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC} "
else
  V8_ENV_PREFIX=""
fi

# R934 Sprint 6 v8 Risk-1 — cluster-demote sidecar gated by
# ``MG_R934_SIDECAR_AUDIT_MODE``. Internal MetricGuard audit runs SET this to
# ``1`` so the cluster-demote sidecar loads. Customer scans / launches without
# this var pinned default OFF (loader returns empty frozenset). Matches
# open_ec2_active_findings_scan.sh L67-80.
R934_SIDECAR_AUDIT_MODE="${MG_R934_SIDECAR_AUDIT_MODE:-}"
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  R934_ENV_PREFIX="MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE} "
else
  R934_ENV_PREFIX=""
fi

# ──────────────────────────────────────────────────────────────────
# 500 repos — r912 new-corpus, deduplicated vs the 262 active-findings set
# LPT-balanced: 28 shards × 17–18 repos. See CORPUS_SELECTION_NOTES.md.
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── S1 (18) — ANCHOR: statsd-instrument ─────────────────────────────
  "https://github.com/Shopify/statsd-instrument.git"
  "https://github.com/moonscript/moonscript.git"
  "https://github.com/moodle/moodle.git"
  "https://github.com/Azure/azure-monitor-baseline-alerts.git"
  "https://github.com/JetBrains/compose-multiplatform.git"
  "https://github.com/PomeloFoundation/Pomelo.EntityFrameworkCore.MySql.git"
  "https://github.com/aerospike/aerospike-client-java.git"
  "https://github.com/apache/commons-pool.git"
  "https://github.com/appwrite/appwrite.git"
  "https://github.com/aws/aws-sdk-go-v2.git"
  "https://github.com/cloud-custodian/cloud-custodian.git"
  "https://github.com/documenso/documenso.git"
  "https://github.com/facebook/react.git"
  "https://github.com/google/zx.git"
  "https://github.com/heartcombo/devise.git"
  "https://github.com/kubernetes-sigs/metrics-server.git"
  "https://github.com/mayuki/Cocona.git"
  "https://github.com/spring-projects/spring-framework.git"

  # ── S2 (18) — ANCHOR: go-grpc-prometheus ─────────────────────────────
  "https://github.com/grpc-ecosystem/go-grpc-prometheus.git"
  "https://github.com/mperham/sidekiq.git"
  "https://github.com/ring-clojure/ring.git"
  "https://github.com/Azure/azure-sdk-for-net.git"
  "https://github.com/JetBrains/kotlin.git"
  "https://github.com/PrefectHQ/prefect.git"
  "https://github.com/agentops-ai/agentops.git"
  "https://github.com/apache/curator.git"
  "https://github.com/aptabase/aptabase.git"
  "https://github.com/aws/aws-sdk-go.git"
  "https://github.com/cloudflare/pingora.git"
  "https://github.com/dolthub/dolt.git"
  "https://github.com/facebook/rocksdb.git"
  "https://github.com/gradle/gradle.git"
  "https://github.com/hivedb/hive.git"
  "https://github.com/kubernetes/kube-state-metrics.git"
  "https://github.com/metabase/metabase.git"
  "https://github.com/square/okhttp.git"

  # ── S3 (18) — ANCHOR: prometheus-cpp ─────────────────────────────
  "https://github.com/jupp0r/prometheus-cpp.git"
  "https://github.com/open-telemetry/opentelemetry-python-contrib.git"
  "https://github.com/ruby-grape/grape.git"
  "https://github.com/Azure/azure-webjobs-sdk.git"
  "https://github.com/Kong/kong.git"
  "https://github.com/PrismLibrary/Prism.git"
  "https://github.com/akka-net/akka.net.git"
  "https://github.com/apache/doris.git"
  "https://github.com/aquasecurity/trivy-operator.git"
  "https://github.com/aws/aws-sdk-net.git"
  "https://github.com/cloudflare/pint.git"
  "https://github.com/domaindrivendev/Swashbuckle.AspNetCore.git"
  "https://github.com/fastify/under-pressure.git"
  "https://github.com/grafana/dashboard-linter.git"
  "https://github.com/honeycombio/beeline-python.git"
  "https://github.com/lagom/lagom.git"
  "https://github.com/microsoft/TypeScript.git"
  "https://github.com/terraform-aws-modules/terraform-aws-cloudwatch.git"

  # ── S4 (18) — ANCHOR: tracing ─────────────────────────────
  "https://github.com/micrometer-metrics/tracing.git"
  "https://github.com/open-telemetry/opentelemetry-swift.git"
  "https://github.com/sogou/workflow.git"
  "https://github.com/Budibase/budibase.git"
  "https://github.com/Lightning-AI/pytorch-lightning.git"
  "https://github.com/Radarr/Radarr.git"
  "https://github.com/akka/akka-grpc.git"
  "https://github.com/apache/druid.git"
  "https://github.com/aquasecurity/trivy.git"
  "https://github.com/awslabs/aws-cloudformation-templates.git"
  "https://github.com/cloudposse/terraform-aws-sns-cloudwatch-alarms.git"
  "https://github.com/dotnet-architecture/eShopOnContainers.git"
  "https://github.com/fastlane/fastlane.git"
  "https://github.com/grafana/grafana-ansible-collection.git"
  "https://github.com/huggingface/diffusers.git"
  "https://github.com/langchain-ai/langchain-experimental.git"
  "https://github.com/microsoft/vscode.git"
  "https://github.com/turbot/steampipe-mod-aws-compliance.git"

  # ── S5 (18) — ANCHOR: client_ruby ─────────────────────────────
  "https://github.com/prometheus/client_ruby.git"
  "https://github.com/openzipkin/zipkin-api.git"
  "https://github.com/zio/zio.git"
  "https://github.com/BullMQ/bullmq.git"
  "https://github.com/Moya/Moya.git"
  "https://github.com/Rapptz/discord.py.git"
  "https://github.com/akka/akka-http.git"
  "https://github.com/apache/groovy.git"
  "https://github.com/ardalis/CleanArchitecture.git"
  "https://github.com/awspring/spring-cloud-aws.git"
  "https://github.com/codecentric/spring-boot-admin.git"
  "https://github.com/dotnet-architecture/eShopOnWeb.git"
  "https://github.com/felangel/bloc.git"
  "https://github.com/grafana/grafana-foundation-sdk.git"
  "https://github.com/huggingface/transformers.git"
  "https://github.com/langchain-ai/langchain.git"
  "https://github.com/newrelic/helm-charts.git"
  "https://github.com/turbot/steampipe-plugin-aws.git"

  # ── S6 (18) — ANCHOR: swift-prometheus ─────────────────────────────
  "https://github.com/swift-server/swift-prometheus.git"
  "https://github.com/openzipkin/zipkin.git"
  "https://github.com/3scale/apicast.git"
  "https://github.com/99designs/gqlgen.git"
  "https://github.com/DataDog/terraform-provider-datadog.git"
  "https://github.com/Netflix/ribbon.git"
  "https://github.com/SteeltoeOSS/Steeltoe.git"
  "https://github.com/angular/angular-cli.git"
  "https://github.com/apache/zookeeper.git"
  "https://github.com/automatisch/automatisch.git"
  "https://github.com/bytecodealliance/wasmtime.git"
  "https://github.com/decaporg/decap-cms.git"
  "https://github.com/elixir-plug/plug.git"
  "https://github.com/giskard-ai/giskard.git"
  "https://github.com/gruntwork-io/terraform-aws-monitoring.git"
  "https://github.com/jellyfin/jellyfin.git"
  "https://github.com/loco-rs/loco.git"
  "https://github.com/prometheus/collectd_exporter.git"

  # ── S7 (18) — ANCHOR: AppFlowy ─────────────────────────────
  "https://github.com/AppFlowy-IO/AppFlowy.git"
  "https://github.com/fluttercommunity/plus_plugins.git"
  "https://github.com/posthog/posthog-js.git"
  "https://github.com/Byron/gitoxide.git"
  "https://github.com/MudBlazor/MudBlazor.git"
  "https://github.com/RasaHQ/rasa.git"
  "https://github.com/akka/akka.git"
  "https://github.com/apache/guacamole-server.git"
  "https://github.com/argoproj/argo-events.git"
  "https://github.com/axios/axios.git"
  "https://github.com/colinhacks/zod.git"
  "https://github.com/dotnet/SqlClient.git"
  "https://github.com/firebase/firebase-js-sdk.git"
  "https://github.com/grafana/grafonnet.git"
  "https://github.com/icsharpcode/ILSpy.git"
  "https://github.com/langfuse/langfuse.git"
  "https://github.com/newrelic/k8s-agents-operator.git"
  "https://github.com/turbot/steampipe.git"

  # ── S8 (18) — ANCHOR: azure-signalr ─────────────────────────────
  "https://github.com/Azure/azure-signalr.git"
  "https://github.com/funcool/promesa.git"
  "https://github.com/ratpack/ratpack.git"
  "https://github.com/CarterCommunity/Carter.git"
  "https://github.com/NLog/NLog.git"
  "https://github.com/ReactiveX/RxJava.git"
  "https://github.com/akka/alpakka-kafka.git"
  "https://github.com/apache/ignite.git"
  "https://github.com/argoproj/argo-helm.git"
  "https://github.com/bagisto/bagisto.git"
  "https://github.com/com-lihaoyi/mill.git"
  "https://github.com/dotnet/efcore.git"
  "https://github.com/flippercloud/flipper.git"
  "https://github.com/grafana/helm-charts.git"
  "https://github.com/immich-app/immich.git"
  "https://github.com/lapce/lapce.git"
  "https://github.com/open-telemetry/opentelemetry-configuration.git"
  "https://github.com/twitter/finagle.git"

  # ── S9 (18) — ANCHOR: durabletask ─────────────────────────────
  "https://github.com/Azure/durabletask.git"
  "https://github.com/hashicorp/go-metrics.git"
  "https://github.com/rcrowley/go-metrics.git"
  "https://github.com/ChartsOrg/Charts.git"
  "https://github.com/NServiceBus/NServiceBus.git"
  "https://github.com/ReactiveX/RxSwift.git"
  "https://github.com/akuity/kargo.git"
  "https://github.com/apache/kyuubi.git"
  "https://github.com/argoproj/argo-workflows.git"
  "https://github.com/baidu/brpc.git"
  "https://github.com/commander-js/commander.js.git"
  "https://github.com/dotnet/roslyn.git"
  "https://github.com/fluent/fluent-bit.git"
  "https://github.com/grafana/jfr-parser.git"
  "https://github.com/influxdata/chronograf.git"
  "https://github.com/laravel/framework.git"
  "https://github.com/openresty/lua-nginx-module.git"
  "https://github.com/xtdb/xtdb.git"

  # ── S10 (18) — ANCHOR: browser-sdk ─────────────────────────────
  "https://github.com/DataDog/browser-sdk.git"
  "https://github.com/huggingface/accelerate.git"
  "https://github.com/seancorfield/next-jdbc.git"
  "https://github.com/ClickHouse/ClickHouse.git"
  "https://github.com/Netflix/Hystrix.git"
  "https://github.com/RicoSuter/NSwag.git"
  "https://github.com/alacritty/alacritty.git"
  "https://github.com/apache/maven.git"
  "https://github.com/ariga/atlas.git"
  "https://github.com/baptisteArno/typebot.io.git"
  "https://github.com/confident-ai/deepeval.git"
  "https://github.com/dubinc/dub.git"
  "https://github.com/fluent/fluentd.git"
  "https://github.com/grafana/k6-operator.git"
  "https://github.com/influxdata/helm-charts.git"
  "https://github.com/laravel/laravel.git"
  "https://github.com/openshift/cluster-monitoring-operator.git"
  "https://github.com/InsertKoinIO/koin.git"

  # ── S11 (18) — ANCHOR: dogstatsd-ruby ─────────────────────────────
  "https://github.com/DataDog/dogstatsd-ruby.git"
  "https://github.com/inngest/inngest.git"
  "https://github.com/spotify/scio.git"
  "https://github.com/CnosDB/cnosdb.git"
  "https://github.com/Netflix/archaius.git"
  "https://github.com/SQLStreamStore/SqlStreamStore.git"
  "https://github.com/alexliesenfeld/health.git"
  "https://github.com/apache/pekko-http.git"
  "https://github.com/armon/go-metrics.git"
  "https://github.com/bats-core/bats-core.git"
  "https://github.com/coroot/coroot.git"
  "https://github.com/eclipse/microprofile-metrics.git"
  "https://github.com/flutter/flutter.git"
  "https://github.com/grafana/oncall.git"
  "https://github.com/influxdata/influxdb.git"
  "https://github.com/laudspeaker/laudspeaker.git"
  "https://github.com/pganalyze/collector.git"
  "https://github.com/Kotlin/kotlinx.coroutines.git"

  # ── S12 (18) — ANCHOR: json-schema ─────────────────────────────
  "https://github.com/JsonSchema/json-schema.git"
  "https://github.com/jOOQ/jOOQ.git"
  "https://github.com/sqlfluff/sqlfluff.git"
  "https://github.com/Coravel/Coravel.git"
  "https://github.com/Netflix/atlas.git"
  "https://github.com/SeleniumHQ/selenium.git"
  "https://github.com/alibaba/Sentinel.git"
  "https://github.com/apache/rocketmq-client-go.git"
  "https://github.com/arrow-kt/arrow.git"
  "https://github.com/bcit-ci/CodeIgniter.git"
  "https://github.com/cossacklabs/acra.git"
  "https://github.com/elastic/apm-agent-java.git"
  "https://github.com/fluxcd/helm-controller.git"
  "https://github.com/grafana/tanka.git"
  "https://github.com/influxdata/telegraf-operator.git"
  "https://github.com/leafo/lapis.git"
  "https://github.com/php/php-src.git"
  "https://github.com/amacneil/dbmate.git"

  # ── S13 (18) — ANCHOR: LuaJIT ─────────────────────────────
  "https://github.com/LuaJIT/LuaJIT.git"
  "https://github.com/jaegertracing/jaeger-ui.git"
  "https://github.com/swagger-api/swagger-codegen.git"
  "https://github.com/DapperLib/Dapper.git"
  "https://github.com/Netflix/concurrency-limits.git"
  "https://github.com/SerenityOS/serenity.git"
  "https://github.com/alibaba/arthas.git"
  "https://github.com/apache/rocketmq-connect.git"
  "https://github.com/ash-project/ash.git"
  "https://github.com/ben-manes/caffeine.git"
  "https://github.com/crossplane/provider-aws.git"
  "https://github.com/elastic/elastic-agent.git"
  "https://github.com/flyway/flyway.git"
  "https://github.com/grafana/terraform-provider-grafana.git"
  "https://github.com/integrations/terraform-provider-github.git"
  "https://github.com/ledgetech/lua-resty-http.git"
  "https://github.com/pinterest/ktlint.git"
  "https://github.com/dbcli/pgcli.git"

  # ── S14 (18) — ANCHOR: Amplitude-JavaScript ─────────────────────────────
  "https://github.com/amplitude/Amplitude-JavaScript.git"
  "https://github.com/jenkinsci/configuration-as-code-plugin.git"
  "https://github.com/tarantool/tarantool.git"
  "https://github.com/DataDog/datadog-go.git"
  "https://github.com/Netflix/conductor.git"
  "https://github.com/ServiceStack/ServiceStack.git"
  "https://github.com/alibaba/canal.git"
  "https://github.com/apache/shiro.git"
  "https://github.com/asim/go-micro.git"
  "https://github.com/biomejs/biome.git"
  "https://github.com/curl/curl.git"
  "https://github.com/elastic/elasticsearch-net.git"
  "https://github.com/forem/forem.git"
  "https://github.com/grails/grails-core.git"
  "https://github.com/isar-community/isar.git"
  "https://github.com/leptos-rs/leptos.git"
  "https://github.com/playframework/playframework.git"
  "https://github.com/lunarmodules/luasocket.git"

  # ── S15 (18) — ANCHOR: apollo ─────────────────────────────
  "https://github.com/apolloconfig/apollo.git"
  "https://github.com/jenkinsci/credentials-plugin.git"
  "https://github.com/triggerdotdev/trigger.dev.git"
  "https://github.com/DataDog/dd-trace-go.git"
  "https://github.com/Netflix/dispatch.git"
  "https://github.com/ShareX/ShareX.git"
  "https://github.com/alibaba/fastjson.git"
  "https://github.com/apache/skywalking.git"
  "https://github.com/aspnetboilerplate/aspnetboilerplate.git"
  "https://github.com/bitcoin/bitcoin.git"
  "https://github.com/d3/d3.git"
  "https://github.com/elastic/elasticsearch-py.git"
  "https://github.com/fp-ts/fp-ts.git"
  "https://github.com/graphql-java/graphql-java-spring.git"
  "https://github.com/jaegertracing/helm-charts.git"
  "https://github.com/lerna/lerna.git"
  "https://github.com/prometheus-community/helm-charts.git"
  "https://github.com/twitter/algebird.git"

  # ── S16 (17) — ANCHOR: swift-statsd-client ─────────────────────────────
  "https://github.com/apple/swift-statsd-client.git"
  "https://github.com/jenkinsci/docker-workflow-plugin.git"
  "https://github.com/vesoft-inc/nebula.git"
  "https://github.com/DataDog/dd-trace-js.git"
  "https://github.com/Netflix/edda.git"
  "https://github.com/Sonarr/Sonarr.git"
  "https://github.com/alibaba/spring-cloud-alibaba.git"
  "https://github.com/apache/solr.git"
  "https://github.com/astral-sh/ruff.git"
  "https://github.com/bitwalker/libcluster.git"
  "https://github.com/dart-lang/sdk.git"
  "https://github.com/elastic/logstash.git"
  "https://github.com/framer/motion.git"
  "https://github.com/graphql-java/graphql-java.git"
  "https://github.com/jaegertracing/jaeger.git"
  "https://github.com/lightning-ai/torchmetrics.git"
  "https://github.com/prometheus-community/json_exporter.git"

  # ── S17 (17) — ANCHOR: aptabase-cli ─────────────────────────────
  "https://github.com/aptabase/aptabase-cli.git"
  "https://github.com/jenkinsci/git-plugin.git"
  "https://github.com/weavejester/compojure.git"
  "https://github.com/DataDog/dd-trace-py.git"
  "https://github.com/Netflix/eureka.git"
  "https://github.com/SpecFlowOSS/SpecFlow.git"
  "https://github.com/amphp/amp.git"
  "https://github.com/apache/spark.git"
  "https://github.com/async-graphql/async-graphql.git"
  "https://github.com/blitz-js/blitz.git"
  "https://github.com/dask/dask.git"
  "https://github.com/electron/electron.git"
  "https://github.com/freebsd/freebsd-src.git"
  "https://github.com/grpc/grpc-java.git"
  "https://github.com/javalin/javalin.git"
  "https://github.com/liquibase/liquibase.git"
  "https://github.com/prometheus-community/windows_exporter.git"

  # ── S18 (17) — ANCHOR: spec ─────────────────────────────
  "https://github.com/asyncapi/spec.git"
  "https://github.com/jenkinsci/kubernetes-plugin.git"
  "https://github.com/zio/zio-kafka.git"
  "https://github.com/DataDog/helm-charts.git"
  "https://github.com/Netflix/hollow.git"
  "https://github.com/StackExchange/Dapper.git"
  "https://github.com/anchore/grype.git"
  "https://github.com/apache/superset.git"
  "https://github.com/authelia/authelia.git"
  "https://github.com/bridgecrewio/checkov.git"
  "https://github.com/databricks/delta-rs.git"
  "https://github.com/elixir-ecto/ecto.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/grpc/grpc-kotlin.git"
  "https://github.com/javaparser/javaparser.git"
  "https://github.com/llvm/llvm-project.git"
  "https://github.com/prometheus-operator/kube-prometheus.git"

  # ── S19 (17) — ANCHOR: amplify-cli ─────────────────────────────
  "https://github.com/aws-amplify/amplify-cli.git"
  "https://github.com/jenkinsci/pipeline-model-definition-plugin.git"
  "https://github.com/zio/zio-telemetry.git"
  "https://github.com/DataDog/integrations-extras.git"
  "https://github.com/Netflix/metaflow.git"
  "https://github.com/StackExchange/StackExchange.Redis.git"
  "https://github.com/android/architecture-samples.git"
  "https://github.com/apache/tomcat.git"
  "https://github.com/authzed/spicedb.git"
  "https://github.com/burningalchemist/sql_exporter.git"
  "https://github.com/dbt-labs/dbt-core.git"
  "https://github.com/elixir-lang/elixir.git"
  "https://github.com/getsentry/sentry-python.git"
  "https://github.com/grpc/grpc-swift.git"
  "https://github.com/jekyll/jekyll.git"
  "https://github.com/lm-sys/FastChat.git"
  "https://github.com/prometheus/blackbox_exporter.git"

  # ── S20 (18) — ANCHOR: aws-sdk-kotlin ─────────────────────────────
  "https://github.com/awslabs/aws-sdk-kotlin.git"
  "https://github.com/jenkinsci/workflow-cps-plugin.git"
  "https://github.com/GoogleCloudPlatform/terraformer.git"
  "https://github.com/APITable/apitable.git"
  "https://github.com/Effect-TS/effect.git"
  "https://github.com/Netflix/servo.git"
  "https://github.com/TanStack/query.git"
  "https://github.com/angular/angular.git"
  "https://github.com/apollographql/apollo-server.git"
  "https://github.com/autometrics-dev/autometrics-rs.git"
  "https://github.com/cabol/nebulex.git"
  "https://github.com/deepset-ai/haystack.git"
  "https://github.com/elysiajs/elysia.git"
  "https://github.com/gleam-lang/gleam.git"
  "https://github.com/guzzle/guzzle.git"
  "https://github.com/jenkinsci/jenkins.git"
  "https://github.com/lodash/lodash.git"
  "https://github.com/prometheus/haproxy_exporter.git"

  # ── S21 (18) — ANCHOR: manifold ─────────────────────────────
  "https://github.com/clj-commons/manifold.git"
  "https://github.com/jsonnet-bundler/jsonnet-bundler.git"
  "https://github.com/Kitura/Kitura.git"
  "https://github.com/AUTOMATIC1111/stable-diffusion-webui.git"
  "https://github.com/GoogleCloudPlatform/cloud-foundation-fabric.git"
  "https://github.com/Netflix/spectator-go.git"
  "https://github.com/TanStack/router.git"
  "https://github.com/ankane/ahoy.git"
  "https://github.com/apollographql/router.git"
  "https://github.com/autometrics-dev/autometrics-ts.git"
  "https://github.com/celery/celery.git"
  "https://github.com/defold/defold.git"
  "https://github.com/emilkowalski/sonner.git"
  "https://github.com/godotengine/godot.git"
  "https://github.com/haiku/haiku.git"
  "https://github.com/jenkinsci/pipeline-plugin.git"
  "https://github.com/logto-io/logto.git"
  "https://github.com/prometheus/jmx_exporter.git"

  # ── S22 (18) — ANCHOR: landscape ─────────────────────────────
  "https://github.com/cncf/landscape.git"
  "https://github.com/leafo/sitegen.git"
  "https://github.com/PrestaShop/PrestaShop.git"
  "https://github.com/Alamofire/Alamofire.git"
  "https://github.com/GoogleCloudPlatform/monitoring-dashboard-samples.git"
  "https://github.com/Netflix/spectator-py.git"
  "https://github.com/Textualize/textual.git"
  "https://github.com/ankane/blazer.git"
  "https://github.com/apple/swift-distributed-actors.git"
  "https://github.com/aws-amplify/amplify-js.git"
  "https://github.com/celery/kombu.git"
  "https://github.com/denoland/deno.git"
  "https://github.com/envoyproxy/envoy.git"
  "https://github.com/google/guava.git"
  "https://github.com/hashicorp/terraform-provider-azurerm.git"
  "https://github.com/jeremylong/DependencyCheck.git"
  "https://github.com/longhorn/charts.git"
  "https://github.com/prometheus/pushgateway.git"

  # ── S23 (18) — ANCHOR: aws-api ─────────────────────────────
  "https://github.com/cognitect-labs/aws-api.git"
  "https://github.com/localsend/localsend.git"
  "https://github.com/api-platform/api-platform.git"
  "https://github.com/ArroyoSystems/arroyo.git"
  "https://github.com/GoogleCloudPlatform/prometheus-engine.git"
  "https://github.com/Netflix/spectator.git"
  "https://github.com/Traccar/traccar.git"
  "https://github.com/ansible/ansible.git"
  "https://github.com/apple/swift-distributed-tracing.git"
  "https://github.com/aws-controllers-k8s/community.git"
  "https://github.com/cerbos/cerbos-sdk-node.git"
  "https://github.com/detekt/detekt.git"
  "https://github.com/eslint/eslint.git"
  "https://github.com/google/guice.git"
  "https://github.com/hashicorp/terraform-provider-datadog.git"
  "https://github.com/jina-ai/jina.git"
  "https://github.com/lucia-auth/lucia.git"
  "https://github.com/prometheus/snmp_exporter.git"

  # ── S24 (18) — ANCHOR: lua-http ─────────────────────────────
  "https://github.com/daurnimator/lua-http.git"
  "https://github.com/love2d/love.git"
  "https://github.com/cashapp/sqldelight.git"
  "https://github.com/AutoFixture/AutoFixture.git"
  "https://github.com/HangfireIO/Hangfire.git"
  "https://github.com/OAI/OpenAPI-Specification.git"
  "https://github.com/VictoriaMetrics/helm-charts.git"
  "https://github.com/ant-design/ant-design.git"
  "https://github.com/apple/swift-log.git"
  "https://github.com/aws/amazon-cloudwatch-agent.git"
  "https://github.com/chartjs/Chart.js.git"
  "https://github.com/dioxuslabs/dioxus.git"
  "https://github.com/evanw/esbuild.git"
  "https://github.com/google/jax.git"
  "https://github.com/hashicorp/terraform-provider-google.git"
  "https://github.com/jotaijs/jotai.git"
  "https://github.com/makeplane/plane.git"
  "https://github.com/python/cpython.git"

  # ── S25 (18) — ANCHOR: re-frame ─────────────────────────────
  "https://github.com/day8/re-frame.git"
  "https://github.com/lua/lua.git"
  "https://github.com/cycloidio/terracognita.git"
  "https://github.com/AutoMapper/AutoMapper.git"
  "https://github.com/Homebrew/brew.git"
  "https://github.com/Odoo/odoo.git"
  "https://github.com/abpframework/abp.git"
  "https://github.com/antonbabenko/pre-commit-terraform.git"
  "https://github.com/apple/swift-metrics.git"
  "https://github.com/aws/aws-cdk.git"
  "https://github.com/circe/circe.git"
  "https://github.com/discourse/discourse.git"
  "https://github.com/expressjs/express.git"
  "https://github.com/google/ksp.git"
  "https://github.com/hashicorp/terraform-provider-helm.git"
  "https://github.com/jupyter/notebook.git"
  "https://github.com/mantine-dev/mantine.git"
  "https://github.com/rrousselGit/riverpod.git"

  # ── S26 (18) — ANCHOR: dotnet-monitor ─────────────────────────────
  "https://github.com/dotnet/dotnet-monitor.git"
  "https://github.com/luarocks/luarocks.git"
  "https://github.com/elixir-tesla/tesla.git"
  "https://github.com/Automattic/wordpress.git"
  "https://github.com/IdentityServer/IdentityServer.git"
  "https://github.com/OrchardCMS/OrchardCore.git"
  "https://github.com/abseil/abseil-cpp.git"
  "https://github.com/apache/activemq.git"
  "https://github.com/apple/swift-nio.git"
  "https://github.com/aws/aws-cli.git"
  "https://github.com/clearml/clearml.git"
  "https://github.com/dittofeed/dittofeed.git"
  "https://github.com/fabric/fabric.git"
  "https://github.com/google/leveldb.git"
  "https://github.com/hashicorp/terraform-provider-kubernetes.git"
  "https://github.com/kotlin-orm/ktorm.git"
  "https://github.com/mastodon/mastodon.git"
  "https://github.com/ruby/ruby.git"

  # ── S27 (18) — ANCHOR: flame ─────────────────────────────
  "https://github.com/flame-engine/flame.git"
  "https://github.com/lucko/spark.git"
  "https://github.com/grpc/grpc-web.git"
  "https://github.com/AvaloniaUI/Avalonia.git"
  "https://github.com/JamesNK/Newtonsoft.Json.git"
  "https://github.com/PagerDuty/go-pagerduty.git"
  "https://github.com/absinthe-graphql/absinthe.git"
  "https://github.com/apache/apisix.git"
  "https://github.com/apple/swift-service-lifecycle.git"
  "https://github.com/aws/aws-for-fluent-bit.git"
  "https://github.com/clerk/javascript.git"
  "https://github.com/django/django.git"
  "https://github.com/facebook/draft-js.git"
  "https://github.com/google/mtail.git"
  "https://github.com/hashicorp/terraform-provider-vault.git"
  "https://github.com/ktorio/ktor.git"
  "https://github.com/matomo-org/matomo.git"
  "https://github.com/rust-lang/rust.git"

  # ── S28 (18) — ANCHOR: plugins ─────────────────────────────
  "https://github.com/flutter/plugins.git"
  "https://github.com/mixpanel/mixpanel-js.git"
  "https://github.com/metosin/reitit.git"
  "https://github.com/Azure/azure-functions-dotnet-worker.git"
  "https://github.com/JetBrains/Exposed.git"
  "https://github.com/Polly-Contrib/WaitAndRetry.git"
  "https://github.com/activepieces/activepieces.git"
  "https://github.com/apache/calcite.git"
  "https://github.com/apple/swift.git"
  "https://github.com/aws/aws-lambda-dotnet.git"
  "https://github.com/clojure/clojure.git"
  "https://github.com/docker-library/official-images.git"
  "https://github.com/facebook/react-native.git"
  "https://github.com/google/truth.git"
  "https://github.com/hashicorp/terraform.git"
  "https://github.com/kubernetes-sigs/custom-metrics-apiserver.git"
  "https://github.com/matplotlib/matplotlib.git"
  "https://github.com/sbt/sbt.git"

)

# Common basename collisions across the 500 (operator renames clone dir
# to "${org}-${name}" to avoid clobber).
COLLISION_NAMES="helm-charts go-metrics terraform-provider-datadog spark router atlas Dapper operator agent charts gateway connector flux queues"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZES=(18 18 18 18 18 18 18 18 18 18 18 18 18 18 18 17 17 17 17 18 18 18 18 18 18 18 18 18)
SHARD_STARTS=(0 18 36 54 72 90 108 126 144 162 180 198 216 234 252 270 287 304 321 338 356 374 392 410 428 446 464 482)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard R912 New-Corpus Scan Launcher (500 repos)"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (4hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~2-4hr"
echo "  Branch:  ${BRANCH}"
echo "  Watchdog: hard ${INSTANCE_MAX_MINUTES}m boot-time deadline"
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
# Armed BEFORE anything else so a hung scan can never outlive it. Matches
# open_ec2_active_findings_scan.sh L498-505. Kernel-level delayed halt +
# background killer; --instance-initiated-shutdown-behavior=terminate
# turns the halt into termination.
shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

# Asia/Jerusalem TZ — match scripts/ec2/open_ec2_active_findings_scan.sh's
# TZ=Asia/Jerusalem env on the scan invocation. Applied system-wide so logs
# and timestamps in the shard log use local time.
timedatectl set-timezone Asia/Jerusalem 2>/dev/null || \
  ln -sf /usr/share/zoneinfo/Asia/Jerusalem /etc/localtime || true
export TZ=Asia/Jerusalem

echo "=== MetricGuard ${ROUND} — New-Corpus Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "=== Watchdog armed: hard ${INSTANCE_MAX_MINUTES}m deadline ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Time: \$(date)"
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

# Clone MetricGuard from MG_SCAN_BRANCH (default ``main``). Supports SHA-pinning
# per round937 launcher post-mortem: ``git clone --depth 1 --branch <ref>`` only
# accepts BRANCH/TAG names, not arbitrary SHAs. Mirrors the SHA-or-branch probe
# in open_ec2_active_findings_scan.sh L540-568.
REGION="us-east-1"
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && echo "ERROR: No GitHub token" && exit 1

git config --global url."https://x-access-token:\${GH_TOKEN}@github.com/".insteadOf "https://github.com/"
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
if [[ "${BRANCH}" =~ ^[a-f0-9]{7,40}$ ]]; then
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a SHA — clone main + checkout ==="
  git clone "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
  git checkout "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
  HEAD_SHA=\$(git rev-parse HEAD)
  echo "=== MetricGuard HEAD at \${HEAD_SHA} (pinned to ${BRANCH}) ==="
else
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a branch/tag — shallow clone --branch ==="
  git clone --depth 1 --branch ${BRANCH} "https://x-access-token:\${GH_TOKEN}@github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed for branch ${BRANCH}"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
fi
# Defensive guard: must be in /opt/MetricGuard so .venv lands at /opt/MetricGuard/.venv.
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
echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="helm-charts go-metrics terraform-provider-datadog spark router atlas Dapper operator agent charts gateway connector flux queues"
REPOS_DIR="/opt/MetricGuard/repos"
mkdir -p "\$REPOS_DIR"

echo "=== Cloning \${#SHARD_REPOS[@]} repos for shard S${SHARD} ==="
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
echo "=== Repos cloned: \$(ls -d \$REPOS_DIR/*/ 2>/dev/null | wc -l) ==="
chown -R ec2-user:ec2-user /opt/MetricGuard

# ── Run scan ───────────────────────────────────────────────────────
echo "=== Starting New-Corpus shard S${SHARD} scan ==="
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
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== New-Corpus Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-active-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=new-corpus}]" \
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
echo "All ${NUM_SHARDS} New-Corpus instances launched. Waiting for IPs..."
sleep 15

# Sidecar for .vscode/tasks.json — same contract as the active-findings
# launcher so the existing tail_shard.sh / Tail All Shards task works
# unchanged. ROUND disambiguates this scan from the 262-repo Sprint B run.
# Two scans must NOT run simultaneously (single sidecar file).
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
echo "  MetricGuard ${ROUND} — New Corpus (${NUM_SHARDS} shards, ${TOTAL_REPOS} repos)"
echo "  ${INSTANCE_TYPE} (64 vCPU, 128GB ARM64)"
echo "  Cost: ~\$0.60/hr × ${NUM_SHARDS} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (3.5hr est.)"
echo "================================================================"
