#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Remaining-Corpus Scan (604 repos)
# Source: S3 scan-history union minus the 262 active-findings repos and
# the 500 r912 new-corpus repos. Derived 2026-06-14 from
# Reports/audits/s3_scanned_repos.txt (1,351 unique repos ever scanned).
# Languages: full 22-language scanner dispatch (Go, Python, TS/JS, Java, C#,
# Rust, Kotlin, Scala, Ruby, PHP, C/C++, Elixir, Lua, Swift, Dart, Groovy,
# Shell, HCL, YAML, JSON, TOML, SQL).
# Uses c7g.16xlarge (64 vCPU, 128GB RAM) — ARM64 Graviton3
# 28 shards × 64 vCPU = 1,792 vCPU total
# Workers: 62 per shard (64 cores, 2 reserved for OS + SSA engines)
# Shard sizes: 16×22 + 12×21 = 604 (alphabetical packing — no measured wall times yet)
# Est. wall time: ~3-5hr (lots of small libraries + some big runtimes/SDK monorepos)
# Disk: 400GB gp3
# Usage: bash scripts/ec2/open_ec2_remaining_corpus_scan.sh [round_name]
#
# IMPORTANT — collision rule (same as the other two launchers):
#   This script overwrites ~/.metricguard/current_scan with its own ROUND.
#   open_ec2_active_findings_scan.sh and open_ec2_500_repo_corpus_scan.sh
#   write the SAME sidecar. The three launchers must NOT run simultaneously.
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.16xlarge"   # 64 vCPU, 128GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=28
WORKERS=62
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
# Mandatory ROUND name (no silent default — orphaned-instance prevention,
# matches the other two launchers).
ROUND="${1:-${MG_SCAN_ROUND:-}}"
if [ -z "${ROUND}" ]; then
  echo "ERROR: round name is required (no silent default)." >&2
  echo "  Pass as positional arg OR set MG_SCAN_ROUND, e.g.:" >&2
  echo "    bash $0 r955-remaining-corpus-\$(date +%Y%m%d-%H%M)" >&2
  echo "    MG_SCAN_ROUND=r955-... bash $0 r955-..." >&2
  exit 2
fi
BRANCH="${MG_SCAN_BRANCH:-main}"   # override with MG_SCAN_BRANCH=<branch-name>|<sha>
SCAN_TIMEOUT=14400             # 4 hours/repo
DISK_SIZE=400                  # 400GB

# Boot-time hard-deadline watchdog (kernel-level shutdown + background killer).
# Matches the watchdog in the active-findings + 500-repo launchers.
INSTANCE_MAX_MINUTES="${MG_INSTANCE_MAX_MINUTES:-480}"   # 480 min = 8h hard cap
VALIDATE_USER_DATA_ONLY="${MG_VALIDATE_USER_DATA_ONLY:-0}"
USER_DATA_LIMIT_BYTES=16384
USER_DATA_BUDGET_BYTES=13000
if [ "$VALIDATE_USER_DATA_ONLY" != "0" ] && [ "$VALIDATE_USER_DATA_ONLY" != "1" ]; then
  echo "ERROR: MG_VALIDATE_USER_DATA_ONLY must be 0 or 1." >&2
  exit 2
fi

# V8 demotion-logic gate (engine env, threaded into UserData su line). Unset =>
# byte-identical production behaviour. NEVER set =0 for a scoring run.
V8_DEMOTION_LOGIC="${MG_V8_DEMOTION_LOGIC:-}"
if [ -n "${V8_DEMOTION_LOGIC}" ]; then
  V8_ENV_PREFIX="MG_V8_DEMOTION_LOGIC=${V8_DEMOTION_LOGIC} "
else
  V8_ENV_PREFIX=""
fi

# R934 Sprint 6 v8 Risk-1 — cluster-demote sidecar audit-mode gate.
R934_SIDECAR_AUDIT_MODE="${MG_R934_SIDECAR_AUDIT_MODE:-}"
if [ -n "${R934_SIDECAR_AUDIT_MODE}" ]; then
  R934_ENV_PREFIX="MG_R934_SIDECAR_AUDIT_MODE=${R934_SIDECAR_AUDIT_MODE} "
else
  R934_ENV_PREFIX=""
fi

# ──────────────────────────────────────────────────────────────────
# 619 repos — set-difference: S3 1,351 inventory MINUS 262 active-findings MINUS 500 r912 new-corpus.
# Alphabetical packing (URL-sorted); next round should LPT-repack by measured wall time.
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # ── S1 (22) — ANCHOR: kotlinx.serialization ─────────────────────────────
  "https://github.com/Kotlin/kotlinx.serialization.git"
  "https://github.com/OpenAPITools/openapi-generator.git"
  "https://github.com/Seldaek/monolog.git"
  "https://github.com/Telefonica/bull-monitor.git"
  "https://github.com/Testcontainers/testcontainers-java.git"
  "https://github.com/apache/arrow-rs.git"
  "https://github.com/aquasecurity/tfsec.git"
  "https://github.com/assertj/assertj-core.git"
  "https://github.com/aws/aws-sdk-java-v2.git"
  "https://github.com/beanie-dev/beanie.git"
  "https://github.com/benoitc/gunicorn.git"
  "https://github.com/bentoml/BentoML.git"
  "https://github.com/bitwarden/clients.git"
  "https://github.com/bitwarden/server.git"
  "https://github.com/bojand/ghz.git"
  "https://github.com/boto/boto3.git"
  "https://github.com/bottlerocket-os/bottlerocket.git"
  "https://github.com/brettwooldridge/HikariCP.git"
  "https://github.com/bufbuild/connect-go.git"
  "https://github.com/buger/goreplay.git"
  "https://github.com/buildbot/buildbot.git"
  "https://github.com/bwmarrin/discordgo.git"

  # ── S2 (22) — ANCHOR: bytebase ─────────────────────────────
  "https://github.com/bytebase/bytebase.git"
  "https://github.com/cachethq/cachet.git"
  "https://github.com/calcom/cal.com.git"
  "https://github.com/camunda/camunda-bpm-platform.git"
  "https://github.com/camunda/zeebe.git"
  "https://github.com/catchorg/Catch2.git"
  "https://github.com/cerbos/cerbos.git"
  "https://github.com/certbot/certbot.git"
  "https://github.com/chakra-ui/chakra-ui.git"
  "https://github.com/charmbracelet/bubbletea.git"
  "https://github.com/charmbracelet/log.git"
  "https://github.com/circonus-labs/circonus-unified-agent.git"
  "https://github.com/clastix/kamaji.git"
  "https://github.com/cloudevents/sdk-go.git"
  "https://github.com/cloudflare/boringtun.git"
  "https://github.com/cloudposse/terraform-aws-eks-cluster.git"
  "https://github.com/cloudskiff/driftctl.git"
  "https://github.com/cloudwego/hertz.git"
  "https://github.com/cloudwego/kitex.git"
  "https://github.com/cockroachdb/pebble.git"
  "https://github.com/coil-kt/coil.git"
  "https://github.com/commanded/commanded.git"

  # ── S3 (22) — ANCHOR: confluent-kafka-dotnet ─────────────────────────────
  "https://github.com/confluentinc/confluent-kafka-dotnet.git"
  "https://github.com/confluentinc/confluent-kafka-go.git"
  "https://github.com/confluentinc/kafka-streams-examples.git"
  "https://github.com/confluentinc/schema-registry.git"
  "https://github.com/containerd/nerdctl.git"
  "https://github.com/containers/podman.git"
  "https://github.com/coredns/coredns.git"
  "https://github.com/crate/crate.git"
  "https://github.com/cri-o/cri-o.git"
  "https://github.com/crossplane/provider-gcp.git"
  "https://github.com/crystal-lang/crystal.git"
  "https://github.com/cyclops-ui/cyclops.git"
  "https://github.com/cypress-io/cypress.git"
  "https://github.com/dagster-io/dagster.git"
  "https://github.com/dani-garcia/vaultwarden.git"
  "https://github.com/dapr/dapr.git"
  "https://github.com/dart-lang/http.git"
  "https://github.com/dashbitco/broadway.git"
  "https://github.com/datafuselabs/databend.git"
  "https://github.com/dbeaver/dbeaver.git"
  "https://github.com/dbt-labs/dbt-utils.git"
  "https://github.com/debezium/debezium.git"

  # ── S4 (22) — ANCHOR: k9s ─────────────────────────────
  "https://github.com/derailed/k9s.git"
  "https://github.com/dexidp/dex.git"
  "https://github.com/dgraph-io/dgraph.git"
  "https://github.com/directus/directus.git"
  "https://github.com/docker/cli.git"
  "https://github.com/docker/compose.git"
  "https://github.com/doctrine/orm.git"
  "https://github.com/dominikh/go-tools.git"
  "https://github.com/dotnet/core.git"
  "https://github.com/dotnet/diagnostics.git"
  "https://github.com/dotnet/machinelearning.git"
  "https://github.com/dragonflydb/dragonfly.git"
  "https://github.com/dry-rb/dry-monitor.git"
  "https://github.com/dspy-ai/dspy.git"
  "https://github.com/duckdb/duckdb.git"
  "https://github.com/eclipse-vertx/vert.x.git"
  "https://github.com/eclipse/che.git"
  "https://github.com/eclipse/jetty.project.git"
  "https://github.com/elastic/apm-agent-go.git"
  "https://github.com/elastic/apm-agent-nodejs.git"
  "https://github.com/elastic/elasticsearch-ruby.git"
  "https://github.com/elastic/go-elasticsearch.git"

  # ── S5 (22) — ANCHOR: kibana ─────────────────────────────
  "https://github.com/elastic/kibana.git"
  "https://github.com/elixir-ecto/ecto_sql.git"
  "https://github.com/elixir-ecto/postgrex.git"
  "https://github.com/elixir-lang/gen_stage.git"
  "https://github.com/elixir-mint/mint.git"
  "https://github.com/emicklei/go-restful.git"
  "https://github.com/emitter-io/emitter.git"
  "https://github.com/encode/django-rest-framework.git"
  "https://github.com/encode/httpx.git"
  "https://github.com/encode/starlette.git"
  "https://github.com/ent/ent.git"
  "https://github.com/envoyproxy/go-control-plane.git"
  "https://github.com/ethereum/go-ethereum.git"
  "https://github.com/ex-aws/ex_aws.git"
  "https://github.com/fabric8io/kubernetes-client.git"
  "https://github.com/facebook/docusaurus.git"
  "https://github.com/facebook/folly.git"
  "https://github.com/facebook/jest.git"
  "https://github.com/facebook/proxygen.git"
  "https://github.com/falcosecurity/falco.git"
  "https://github.com/fatedier/frp.git"
  "https://github.com/faye/faye.git"

  # ── S6 (22) — ANCHOR: feast ─────────────────────────────
  "https://github.com/feast-dev/feast.git"
  "https://github.com/files-community/Files.git"
  "https://github.com/firecracker-microvm/firecracker.git"
  "https://github.com/firefly-iii/firefly-iii.git"
  "https://github.com/flipt-io/flipt.git"
  "https://github.com/fluentvalidation/fluentvalidation.git"
  "https://github.com/fluxcd/flagger.git"
  "https://github.com/fluxcd/flux.git"
  "https://github.com/fluxcd/flux2.git"
  "https://github.com/frappe/frappe.git"
  "https://github.com/freeCodeCamp/freeCodeCamp.git"
  "https://github.com/fullstorydev/grpcurl.git"
  "https://github.com/getsentry/relay.git"
  "https://github.com/getsentry/sentry-go.git"
  "https://github.com/gin-gonic/gin.git"
  "https://github.com/gitea/gitea.git"
  "https://github.com/github/gh-ost.git"
  "https://github.com/github/scientist.git"
  "https://github.com/glasskube/glasskube.git"
  "https://github.com/go-kit/kit.git"
  "https://github.com/go-kratos/kratos.git"
  "https://github.com/go-playground/validator.git"

  # ── S7 (22) — ANCHOR: task ─────────────────────────────
  "https://github.com/go-task/task.git"
  "https://github.com/gofiber/fiber.git"
  "https://github.com/gogs/gogs.git"
  "https://github.com/gohugoio/hugo.git"
  "https://github.com/golang-migrate/migrate.git"
  "https://github.com/golang/protobuf.git"
  "https://github.com/google/auto.git"
  "https://github.com/google/benchmark.git"
  "https://github.com/google/cadvisor.git"
  "https://github.com/google/cel-go.git"
  "https://github.com/google/go-cloud.git"
  "https://github.com/google/gson.git"
  "https://github.com/google/gvisor.git"
  "https://github.com/google/pprof.git"
  "https://github.com/google/wire.git"
  "https://github.com/gorilla/websocket.git"
  "https://github.com/gotify/server.git"
  "https://github.com/gradio-app/gradio.git"
  "https://github.com/grafana/k6.git"
  "https://github.com/grafana/plugin-validator.git"
  "https://github.com/grafana/scenes.git"
  "https://github.com/grafana/xk6-browser.git"

  # ── S8 (22) — ANCHOR: xk6-output-prometheus-remote ─────────────────────────────
  "https://github.com/grafana/xk6-output-prometheus-remote.git"
  "https://github.com/grafana/xk6-sql.git"
  "https://github.com/grpc-ecosystem/go-grpc-middleware.git"
  "https://github.com/grpc-ecosystem/grpc-gateway.git"
  "https://github.com/grpc/grpc-go.git"
  "https://github.com/grpc/grpc.git"
  "https://github.com/gruntwork-io/terragrunt.git"
  "https://github.com/hapijs/hapi.git"
  "https://github.com/hashicorp/boundary.git"
  "https://github.com/hashicorp/go-plugin.git"
  "https://github.com/hashicorp/packer.git"
  "https://github.com/hashicorp/terraform-cdk.git"
  "https://github.com/hashicorp/terraform-provider-aws.git"
  "https://github.com/hashicorp/terraform-provider-azuread.git"
  "https://github.com/hashicorp/terraform-provider-random.git"
  "https://github.com/hazelcast/hazelcast.git"
  "https://github.com/helm/helm.git"
  "https://github.com/hibernate/hibernate-orm.git"
  "https://github.com/hibiken/asynq.git"
  "https://github.com/home-assistant/core.git"
  "https://github.com/honeycombio/beeline-go.git"
  "https://github.com/hoppscotch/hoppscotch.git"

  # ── S9 (22) — ANCHOR: http-kit ─────────────────────────────
  "https://github.com/http-kit/http-kit.git"
  "https://github.com/http4k/http4k.git"
  "https://github.com/huggingface/datasets.git"
  "https://github.com/inetaf/tcpproxy.git"
  "https://github.com/influxdata/telegraf.git"
  "https://github.com/infracost/infracost.git"
  "https://github.com/ionic-team/ionic-framework.git"
  "https://github.com/ipfs/kubo.git"
  "https://github.com/istio/proxy.git"
  "https://github.com/jaegertracing/jaeger-client-go.git"
  "https://github.com/jaegertracing/jaeger-operator.git"
  "https://github.com/jbogard/MediatR.git"
  "https://github.com/jenkinsci/job-dsl-plugin.git"
  "https://github.com/jhipster/generator-jhipster.git"
  "https://github.com/jmoiron/sqlx.git"
  "https://github.com/jooby-project/jooby.git"
  "https://github.com/jqlang/jq.git"
  "https://github.com/k0sproject/k0s.git"
  "https://github.com/k3s-io/k3s.git"
  "https://github.com/kamon-io/kamon.git"
  "https://github.com/karafka/karafka.git"
  "https://github.com/karafka/waterdrop.git"

  # ── S10 (22) — ANCHOR: kedro ─────────────────────────────
  "https://github.com/kedro-org/kedro.git"
  "https://github.com/keptn/keptn.git"
  "https://github.com/keystonejs/keystone.git"
  "https://github.com/knadh/koanf.git"
  "https://github.com/knative/serving.git"
  "https://github.com/koajs/koa.git"
  "https://github.com/kubeedge/kubeedge.git"
  "https://github.com/kubeflow/training-operator.git"
  "https://github.com/kubernetes-sigs/kind.git"
  "https://github.com/kubernetes-sigs/kustomize.git"
  "https://github.com/kubernetes/client-go.git"
  "https://github.com/kubernetes/kompose.git"
  "https://github.com/kubernetes/minikube.git"
  "https://github.com/kubescape/kubescape.git"
  "https://github.com/laravel/pennant.git"
  "https://github.com/lindb/lindb.git"
  "https://github.com/litedb-org/LiteDB.git"
  "https://github.com/livebook-dev/livebook.git"
  "https://github.com/localstack/localstack.git"
  "https://github.com/locustio/locust.git"
  "https://github.com/loft-sh/loft.git"
  "https://github.com/loft-sh/vcluster.git"

  # ── S11 (22) — ANCHOR: lura ─────────────────────────────
  "https://github.com/luraproject/lura.git"
  "https://github.com/luvit/luvit.git"
  "https://github.com/macrozheng/mall.git"
  "https://github.com/magento/magento2.git"
  "https://github.com/mcollina/pino.git"
  "https://github.com/medusajs/medusa.git"
  "https://github.com/meilisearch/meilisearch-js.git"
  "https://github.com/mem0ai/mem0.git"
  "https://github.com/membraneframework/membrane_core.git"
  "https://github.com/mercurius-js/mercurius.git"
  "https://github.com/meshery/meshery.git"
  "https://github.com/meteor/meteor.git"
  "https://github.com/metriport/metriport.git"
  "https://github.com/micronaut-projects/micronaut-core.git"
  "https://github.com/micronaut-projects/micronaut-gradle-plugin.git"
  "https://github.com/microsoft/ApplicationInsights-dotnet.git"
  "https://github.com/microsoft/PowerToys.git"
  "https://github.com/microsoft/garnet.git"
  "https://github.com/microsoft/kiota.git"
  "https://github.com/microsoft/monaco-editor.git"
  "https://github.com/microsoft/onnxruntime.git"
  "https://github.com/microsoft/playwright.git"

  # ── S12 (22) — ANCHOR: reverse-proxy ─────────────────────────────
  "https://github.com/microsoft/reverse-proxy.git"
  "https://github.com/microsoft/terminal.git"
  "https://github.com/miekg/dns.git"
  "https://github.com/mikro-orm/mikro-orm.git"
  "https://github.com/milvus-io/pymilvus.git"
  "https://github.com/minetest/minetest.git"
  "https://github.com/minio/mc.git"
  "https://github.com/mitmproxy/mitmproxy.git"
  "https://github.com/mlflow/mlflow.git"
  "https://github.com/moby/buildkit.git"
  "https://github.com/moby/moby.git"
  "https://github.com/mockk/mockk.git"
  "https://github.com/modal-labs/modal-client.git"
  "https://github.com/moleculerjs/moleculer.git"
  "https://github.com/mongodb/mongo.git"
  "https://github.com/mongodb/motor.git"
  "https://github.com/mongodb/terraform-provider-mongodbatlas.git"
  "https://github.com/monicahq/monica.git"
  "https://github.com/moq/moq4.git"
  "https://github.com/mozilla/sccache.git"
  "https://github.com/mrdoob/three.js.git"
  "https://github.com/mtrudel/bandit.git"

  # ── S13 (22) — ANCHOR: material-ui ─────────────────────────────
  "https://github.com/mui/material-ui.git"
  "https://github.com/mwaskom/seaborn.git"
  "https://github.com/mxgmn/WaveFunctionCollapse.git"
  "https://github.com/mybatis/mybatis-3.git"
  "https://github.com/nats-io/nats-server.git"
  "https://github.com/nektos/act.git"
  "https://github.com/neo4j/neo4j-dotnet-driver.git"
  "https://github.com/neo4j/neo4j-java-driver.git"
  "https://github.com/neo4j/neo4j.git"
  "https://github.com/neondatabase/neon.git"
  "https://github.com/neovim/neovim.git"
  "https://github.com/nerves-project/nerves.git"
  "https://github.com/nestjs/nest.git"
  "https://github.com/nestjs/throttler.git"
  "https://github.com/netbox-community/netbox.git"
  "https://github.com/newrelic/newrelic-java-agent.git"
  "https://github.com/newrelic/node-newrelic.git"
  "https://github.com/newrelic/terraform-provider-newrelic.git"
  "https://github.com/nextauthjs/next-auth.git"
  "https://github.com/nextcloud/server.git"
  "https://github.com/nhibernate/nhibernate-core.git"
  "https://github.com/nhost/nhost.git"

  # ── S14 (22) — ANCHOR: gpt-runner ─────────────────────────────
  "https://github.com/nicepkg/gpt-runner.git"
  "https://github.com/nickel-lang/nickel.git"
  "https://github.com/nicklockwood/SwiftFormat.git"
  "https://github.com/nikic/PHP-Parser.git"
  "https://github.com/nim-lang/Nim.git"
  "https://github.com/nmap/nmap.git"
  "https://github.com/nocodb/nocodb.git"
  "https://github.com/node-fetch/node-fetch.git"
  "https://github.com/nodejs/node.git"
  "https://github.com/nopSolutions/nopCommerce.git"
  "https://github.com/npgsql/efcore.pg.git"
  "https://github.com/npgsql/npgsql.git"
  "https://github.com/npm/cli.git"
  "https://github.com/nrwl/nx.git"
  "https://github.com/nsqio/nsq.git"
  "https://github.com/numpy/numpy.git"
  "https://github.com/nunit/nunit.git"
  "https://github.com/nuxt/nuxt.git"
  "https://github.com/nvm-sh/nvm.git"
  "https://github.com/oapi-codegen/oapi-codegen.git"
  "https://github.com/oauth2-proxy/oauth2-proxy.git"
  "https://github.com/odin-lang/Odin.git"

  # ── S15 (22) — ANCHOR: ohmyzsh ─────────────────────────────
  "https://github.com/ohmyzsh/ohmyzsh.git"
  "https://github.com/open-feature/go-sdk.git"
  "https://github.com/open-feature/open-feature-operator.git"
  "https://github.com/open-policy-agent/conftest.git"
  "https://github.com/open-policy-agent/gatekeeper.git"
  "https://github.com/open-policy-agent/opa.git"
  "https://github.com/open-telemetry/opamp-go.git"
  "https://github.com/open-telemetry/opentelemetry-cpp.git"
  "https://github.com/open-telemetry/opentelemetry-go.git"
  "https://github.com/open-telemetry/opentelemetry-helm-charts.git"
  "https://github.com/open-telemetry/opentelemetry-java-contrib.git"
  "https://github.com/open-telemetry/opentelemetry-java-instrumentation.git"
  "https://github.com/open-telemetry/opentelemetry-java.git"
  "https://github.com/open-telemetry/opentelemetry-js-contrib.git"
  "https://github.com/open-telemetry/opentelemetry-js.git"
  "https://github.com/open-telemetry/opentelemetry-python.git"
  "https://github.com/open-telemetry/opentelemetry-rust.git"
  "https://github.com/open-telemetry/otel-arrow.git"
  "https://github.com/openai/openai-python.git"
  "https://github.com/opencv/opencv.git"
  "https://github.com/openfaas/faas.git"
  "https://github.com/openfga/openfga.git"

  # ── S16 (22) — ANCHOR: openiddict-core ─────────────────────────────
  "https://github.com/openiddict/openiddict-core.git"
  "https://github.com/openresty/openresty.git"
  "https://github.com/opensearch-project/OpenSearch.git"
  "https://github.com/openssl/openssl.git"
  "https://github.com/openzipkin/brave.git"
  "https://github.com/optuna/optuna.git"
  "https://github.com/ory/fosite.git"
  "https://github.com/ory/hydra.git"
  "https://github.com/ory/keto.git"
  "https://github.com/oven-sh/bun.git"
  "https://github.com/palantir/conjure-go.git"
  "https://github.com/palantir/tritium.git"
  "https://github.com/pallets/flask.git"
  "https://github.com/pallets/werkzeug.git"
  "https://github.com/pandas-dev/pandas.git"
  "https://github.com/panjf2000/ants.git"
  "https://github.com/paradigmxyz/reth.git"
  "https://github.com/paramiko/paramiko.git"
  "https://github.com/parcel-bundler/parcel.git"
  "https://github.com/paritytech/substrate.git"
  "https://github.com/parse-community/parse-server.git"
  "https://github.com/payloadcms/payload.git"

  # ── S17 (21) — ANCHOR: phoenix_live_view ─────────────────────────────
  "https://github.com/phoenixframework/phoenix_live_view.git"
  "https://github.com/phoenixframework/phoenix_pubsub.git"
  "https://github.com/phospho-app/phospho.git"
  "https://github.com/photoprism/photoprism.git"
  "https://github.com/php-enqueue/enqueue-dev.git"
  "https://github.com/php-pm/php-pm.git"
  "https://github.com/phpstan/phpstan.git"
  "https://github.com/pi-hole/pi-hole.git"
  "https://github.com/pimcore/pimcore.git"
  "https://github.com/planetscale/database-js.git"
  "https://github.com/plausible/analytics.git"
  "https://github.com/plotly/plotly.py.git"
  "https://github.com/pmndrs/react-spring.git"
  "https://github.com/pmndrs/zustand.git"
  "https://github.com/pnpm/pnpm.git"
  "https://github.com/poem-web/poem.git"
  "https://github.com/postgres/postgres.git"
  "https://github.com/preactjs/preact.git"
  "https://github.com/pressly/goose.git"
  "https://github.com/prestodb/presto.git"
  "https://github.com/prettier/prettier.git"

  # ── S18 (21) — ANCHOR: prisma ─────────────────────────────
  "https://github.com/prisma/prisma.git"
  "https://github.com/projectcontour/contour.git"
  "https://github.com/projectreactor/reactor-core.git"
  "https://github.com/projectsveltos/sveltos.git"
  "https://github.com/prometheus-net/prometheus-net.git"
  "https://github.com/prometheus/client_golang.git"
  "https://github.com/prometheus/client_python.git"
  "https://github.com/prometheus/common.git"
  "https://github.com/provectus/kafka-ui.git"
  "https://github.com/psf/requests.git"
  "https://github.com/psycopg/psycopg.git"
  "https://github.com/pulumi/pulumi.git"
  "https://github.com/puma/puma.git"
  "https://github.com/puppeteer/puppeteer.git"
  "https://github.com/pyca/cryptography.git"
  "https://github.com/pydantic/logfire.git"
  "https://github.com/pydantic/pydantic-settings.git"
  "https://github.com/pydantic/pydantic.git"
  "https://github.com/pypa/pip.git"
  "https://github.com/pypa/pipenv.git"
  "https://github.com/pytest-dev/pytest.git"

  # ── S19 (21) — ANCHOR: attrs ─────────────────────────────
  "https://github.com/python-attrs/attrs.git"
  "https://github.com/python-poetry/poetry.git"
  "https://github.com/python-telegram-bot/python-telegram-bot.git"
  "https://github.com/python/mypy.git"
  "https://github.com/pytorch/pytorch.git"
  "https://github.com/pytorch/serve.git"
  "https://github.com/qdrant/qdrant.git"
  "https://github.com/quartz-scheduler/quartz.git"
  "https://github.com/questdb/questdb.git"
  "https://github.com/quickwit-oss/quickwit.git"
  "https://github.com/rabbitmq/rabbitmq-dotnet-client.git"
  "https://github.com/rack/rack.git"
  "https://github.com/radix-ui/primitives.git"
  "https://github.com/rails/rails.git"
  "https://github.com/rapid7/metasploit-framework.git"
  "https://github.com/ray-project/serve.git"
  "https://github.com/reactiveui/ReactiveUI.git"
  "https://github.com/reactivex/rxkotlin.git"
  "https://github.com/redis/redis.git"
  "https://github.com/redisson/redisson.git"
  "https://github.com/redpanda-data/redpanda.git"

  # ── S20 (21) — ANCHOR: redux ─────────────────────────────
  "https://github.com/reduxjs/redux.git"
  "https://github.com/refine-dev/refine.git"
  "https://github.com/remix-run/react-router.git"
  "https://github.com/remix-run/remix.git"
  "https://github.com/resilience4j/resilience4j.git"
  "https://github.com/resque/resque.git"
  "https://github.com/restic/restic.git"
  "https://github.com/restsharp/RestSharp.git"
  "https://github.com/reugn/go-quartz.git"
  "https://github.com/riverqueue/river.git"
  "https://github.com/roadrunner-server/roadrunner.git"
  "https://github.com/robfig/cron.git"
  "https://github.com/rollbar/rollbar-go.git"
  "https://github.com/rollup/rollup.git"
  "https://github.com/rook/rook.git"
  "https://github.com/rubocop/rubocop.git"
  "https://github.com/runatlantis/atlantis.git"
  "https://github.com/rust-lang/cargo.git"
  "https://github.com/rustls/rustls.git"
  "https://github.com/saltstack/salt.git"
  "https://github.com/scalameta/scalameta.git"

  # ── S21 (21) — ANCHOR: ScalaPB ─────────────────────────────
  "https://github.com/scalapb/ScalaPB.git"
  "https://github.com/scipy/scipy.git"
  "https://github.com/scrapy/scrapy.git"
  "https://github.com/scylladb/scylladb.git"
  "https://github.com/seanmonstar/warp.git"
  "https://github.com/searxng/searxng.git"
  "https://github.com/sebastianbergmann/phpunit.git"
  "https://github.com/securego/gosec.git"
  "https://github.com/sequelize/sequelize.git"
  "https://github.com/serilog/serilog-settings-configuration.git"
  "https://github.com/serilog/serilog-sinks-console.git"
  "https://github.com/serilog/serilog.git"
  "https://github.com/serverpod/serverpod.git"
  "https://github.com/shadcn-ui/ui.git"
  "https://github.com/shopware/shopware.git"
  "https://github.com/shuttle-hq/shuttle.git"
  "https://github.com/siderolabs/talos.git"
  "https://github.com/signalfx/signalfx-go-tracing.git"
  "https://github.com/signalfx/signalfx-java.git"
  "https://github.com/sigp/lighthouse.git"
  "https://github.com/sinatra/sinatra.git"

  # ── S22 (21) — ANCHOR: slack ─────────────────────────────
  "https://github.com/slack-go/slack.git"
  "https://github.com/slok/sloth.git"
  "https://github.com/smallrye/smallrye-mutiny.git"
  "https://github.com/sneako/finch.git"
  "https://github.com/socketio/socket.io.git"
  "https://github.com/socketry/falcon.git"
  "https://github.com/sofastack/sofa-boot.git"
  "https://github.com/softwaremill/tapir.git"
  "https://github.com/solidjs/solid-start.git"
  "https://github.com/solo-io/gloo.git"
  "https://github.com/sosedoff/pgweb.git"
  "https://github.com/soto-project/soto.git"
  "https://github.com/spatie/laravel-health.git"
  "https://github.com/spectreconsole/spectre.console.git"
  "https://github.com/spf13/afero.git"
  "https://github.com/spiffe/spire.git"
  "https://github.com/spiral/framework.git"
  "https://github.com/spiral/roadrunner-laravel.git"
  "https://github.com/spockframework/spock.git"
  "https://github.com/spring-cloud/spring-cloud-gateway.git"
  "https://github.com/spring-projects/spring-amqp.git"

  # ── S23 (21) — ANCHOR: spring-authorization-server ─────────────────────────────
  "https://github.com/spring-projects/spring-authorization-server.git"
  "https://github.com/spring-projects/spring-data-jpa.git"
  "https://github.com/spring-projects/spring-data-mongodb.git"
  "https://github.com/spring-projects/spring-data-redis.git"
  "https://github.com/spring-projects/spring-graphql.git"
  "https://github.com/spring-projects/spring-integration.git"
  "https://github.com/spring-projects/spring-kafka.git"
  "https://github.com/spring-projects/spring-security.git"
  "https://github.com/spring-projects/spring-session.git"
  "https://github.com/springdoc/springdoc-openapi.git"
  "https://github.com/sqlalchemy/sqlalchemy.git"
  "https://github.com/sqlc-dev/sqlc.git"
  "https://github.com/sqlmapproject/sqlmap.git"
  "https://github.com/square/retrofit.git"
  "https://github.com/sst/sst.git"
  "https://github.com/steebchen/prisma-client-go.git"
  "https://github.com/storybookjs/storybook.git"
  "https://github.com/strapi/strapi.git"
  "https://github.com/stripe/stripe-go.git"
  "https://github.com/supabase/supabase-flutter.git"
  "https://github.com/supabase/supabase-js.git"

  # ── S24 (21) — ANCHOR: supabase ─────────────────────────────
  "https://github.com/supabase/supabase.git"
  "https://github.com/surface-ui/surface.git"
  "https://github.com/surrealdb/surrealdb.git"
  "https://github.com/sveltejs/kit.git"
  "https://github.com/sveltejs/svelte.git"
  "https://github.com/swagger-api/swagger-ui.git"
  "https://github.com/swaggo/swag.git"
  "https://github.com/swc-project/swc.git"
  "https://github.com/swift-server/RediStack.git"
  "https://github.com/swift-server/async-http-client.git"
  "https://github.com/swift-server/swift-aws-lambda-runtime.git"
  "https://github.com/swoole/swoole.git"
  "https://github.com/symfony/messenger.git"
  "https://github.com/symfony/symfony.git"
  "https://github.com/tailwindlabs/headlessui.git"
  "https://github.com/tailwindlabs/tailwindcss.git"
  "https://github.com/tauri-apps/tauri.git"
  "https://github.com/tektoncd/pipeline.git"
  "https://github.com/tektoncd/triggers.git"
  "https://github.com/temporalio/sdk-core.git"
  "https://github.com/temporalio/sdk-go.git"

  # ── S25 (21) — ANCHOR: sdk-python ─────────────────────────────
  "https://github.com/temporalio/sdk-python.git"
  "https://github.com/terraform-aws-modules/terraform-aws-alb.git"
  "https://github.com/terraform-aws-modules/terraform-aws-eks.git"
  "https://github.com/terraform-aws-modules/terraform-aws-rds.git"
  "https://github.com/terraform-aws-modules/terraform-aws-vpc.git"
  "https://github.com/terraform-google-modules/terraform-google-kubernetes-engine.git"
  "https://github.com/terraform-linters/tflint.git"
  "https://github.com/thanos-io/objstore.git"
  "https://github.com/thingsboard/thingsboard.git"
  "https://github.com/tiangolo/fastapi.git"
  "https://github.com/tiangolo/sqlmodel.git"
  "https://github.com/tikv/pprof-rs.git"
  "https://github.com/timescale/timescaledb.git"
  "https://github.com/tinacms/tinacms.git"
  "https://github.com/tinyhttp/tinyhttp.git"
  "https://github.com/tokio-rs/tokio-metrics.git"
  "https://github.com/tokio-rs/tokio.git"
  "https://github.com/tornadoweb/tornado.git"
  "https://github.com/torvalds/linux.git"
  "https://github.com/tpolecat/skunk.git"
  "https://github.com/traceloop/openllmetry.git"

  # ── S26 (21) — ANCHOR: trailblazer ─────────────────────────────
  "https://github.com/trailblazer/trailblazer.git"
  "https://github.com/tremorlabs/tremor.git"
  "https://github.com/trinodb/trino.git"
  "https://github.com/triton-inference-server/server.git"
  "https://github.com/trpc/trpc.git"
  "https://github.com/twilio/twilio-go.git"
  "https://github.com/twitchtv/twirp.git"
  "https://github.com/typelevel/cats.git"
  "https://github.com/typelevel/doobie.git"
  "https://github.com/typelevel/fs2.git"
  "https://github.com/typeorm/typeorm.git"
  "https://github.com/typestack/routing-controllers.git"
  "https://github.com/uber-go/dig.git"
  "https://github.com/uber-go/fx.git"
  "https://github.com/uber-go/goleak.git"
  "https://github.com/uber-go/zap.git"
  "https://github.com/uber/cadence.git"
  "https://github.com/ueberdosis/tiptap.git"
  "https://github.com/undertow-io/undertow.git"
  "https://github.com/unstructured-io/unstructured.git"
  "https://github.com/urllib3/urllib3.git"

  # ── S27 (21) — ANCHOR: v2ray-core ─────────────────────────────
  "https://github.com/v2fly/v2ray-core.git"
  "https://github.com/valkey-io/valkey.git"
  "https://github.com/valyala/fasthttp.git"
  "https://github.com/vapor/fluent.git"
  "https://github.com/vapor/vapor.git"
  "https://github.com/vendure-ecommerce/vendure.git"
  "https://github.com/vercel/next.js.git"
  "https://github.com/vercel/swr.git"
  "https://github.com/vercel/turborepo.git"
  "https://github.com/vert-x3/vertx-examples.git"
  "https://github.com/vespa-engine/pyvespa.git"
  "https://github.com/visionmedia/debug.git"
  "https://github.com/vitejs/vite.git"
  "https://github.com/vitest-dev/vitest.git"
  "https://github.com/vlang/v.git"
  "https://github.com/volatiletech/sqlboiler.git"
  "https://github.com/voxel51/fiftyone.git"
  "https://github.com/vuetifyjs/vuetify.git"
  "https://github.com/wagtail/wagtail.git"
  "https://github.com/wandb/wandb.git"
  "https://github.com/wasmerio/wasmer.git"

  # ── S28 (21) — ANCHOR: wasp ─────────────────────────────
  "https://github.com/wasp-lang/wasp.git"
  "https://github.com/weaveworks/weave-gitops.git"
  "https://github.com/webpack/webpack.git"
  "https://github.com/websockets/ws.git"
  "https://github.com/whylabs/whylogs.git"
  "https://github.com/wildfly/wildfly.git"
  "https://github.com/windmill-labs/windmill.git"
  "https://github.com/withastro/astro.git"
  "https://github.com/wso2/product-apim.git"
  "https://github.com/xtls/xray-core.git"
  "https://github.com/xunit/xunit.git"
  "https://github.com/yarnpkg/berry.git"
  "https://github.com/ydb-platform/ydb.git"
  "https://github.com/yiisoft/yii2.git"
  "https://github.com/zalando/connexion.git"
  "https://github.com/zalando/logbook.git"
  "https://github.com/zellij-org/zellij.git"
  "https://github.com/zeromicro/go-zero.git"
  "https://github.com/ziglang/zig.git"
  "https://github.com/zio/zio-http.git"
  "https://github.com/zulip/zulip.git"
)

# Intra-set basename collisions (org-prefix rename applied at clone time).
COLLISION_NAMES="cli core kit sdk-go serve server"

TOTAL_REPOS=${#REPOS[@]}
SHARD_SIZES=(22 22 22 22 22 22 22 22 22 22 22 22 22 22 22 22 21 21 21 21 21 21 21 21 21 21 21 21)
SHARD_STARTS=(0 22 44 66 88 110 132 154 176 198 220 242 264 286 308 330 352 373 394 415 436 457 478 499 520 541 562 583)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard Remaining-Corpus Scan Launcher (604 repos)"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (64 vCPU, 128GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (4hr)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~3-5hr"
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
if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  AMI_ID="validation-only"
  SG_ID="validation-only"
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
fi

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

# ── Boot-time hard-deadline watchdog ──────────────────────────────────
shutdown -h +${INSTANCE_MAX_MINUTES} "MetricGuard watchdog: hard ${INSTANCE_MAX_MINUTES}m deadline" || true
( sleep $(( ${INSTANCE_MAX_MINUTES} * 60 + 120 )); /sbin/shutdown -h now; halt -f ) &

# Asia/Jerusalem TZ — match active-findings + 500-corpus launchers.
timedatectl set-timezone Asia/Jerusalem 2>/dev/null || \
  ln -sf /usr/share/zoneinfo/Asia/Jerusalem /etc/localtime || true
export TZ=Asia/Jerusalem

echo "=== MetricGuard ${ROUND} — Remaining-Corpus Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
echo "=== Watchdog armed: hard ${INSTANCE_MAX_MINUTES}m deadline ==="
echo "Commit: ${GIT_COMMIT} (${GIT_BRANCH})"
echo "Time: \$(date)"
echo "Cores: \$(nproc)"
echo "RAM: \$(free -h | awk '/Mem:/{print \$2}')"

# Install deps (AL2023 ARM64)
dnf install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || \
yum install -y -q python3.11 python3.11-pip git jq gcc gcc-c++ make nodejs npm java-21-amazon-corretto-devel maven icu libicu > /dev/null 2>&1 || true
echo "=== dnf/yum install done ==="

# Install the analyzer module's required Go toolchain.
curl -sSL https://go.dev/dl/go1.27.0.linux-arm64.tar.gz | tar -C /usr/local -xz
ln -sf /usr/local/go/bin/go /usr/local/bin/go
echo "Go: \$(go version)"

# Install .NET 10 SDK for C# SSA (ARM64)
curl -sSL https://dot.net/v1/dotnet-install.sh | bash /dev/stdin --channel 10.0 --install-dir /usr/share/dotnet
ln -sf /usr/share/dotnet/dotnet /usr/local/bin/dotnet || true

# Clone MetricGuard — SHA-or-branch probe (matches active-findings launcher).
# The token is fetched without shell-tracing so it never lands in logs.
REGION="us-east-1"
set +x
GH_TOKEN=\$(aws secretsmanager get-secret-value --secret-id metricguard/staging/github-token --region "\$REGION" --query SecretString --output text)
[ -z "\$GH_TOKEN" ] && { echo "ERROR: No GitHub token"; exit 1; }
export GONOSUMCHECK=* GONOSUMDB=* GOFLAGS=-mod=mod GOPRIVATE=github.com/*

cd /opt
GH_AUTH=\$(printf 'x-access-token:%s' "\$GH_TOKEN" | base64 | tr -d '\n')
if [[ "${BRANCH}" =~ ^[a-f0-9]{7,40}$ ]]; then
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a SHA — clone main + checkout ==="
  git clone \
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
  git checkout "${BRANCH}" || { echo "ERROR: git checkout ${BRANCH} failed"; exit 1; }
  HEAD_SHA=\$(git rev-parse HEAD)
  echo "=== MetricGuard HEAD at \${HEAD_SHA} (pinned to ${BRANCH}) ==="
else
  echo "=== MG_SCAN_BRANCH=${BRANCH} looks like a branch/tag — shallow clone --branch ==="
  git clone --depth 1 --branch ${BRANCH} \
    -c http."https://github.com/".extraheader="AUTHORIZATION: basic \${GH_AUTH}" \
    "https://github.com/Yossi-Cohen19/MetricGuard.git" || { echo "ERROR: MetricGuard clone failed for branch ${BRANCH}"; exit 1; }
  cd MetricGuard || { echo "ERROR: cd MetricGuard failed after clone"; exit 1; }
fi
unset GH_TOKEN GH_AUTH
set -x

[ "\$(pwd)" = "/opt/MetricGuard" ] || { echo "ERROR: expected CWD=/opt/MetricGuard, got \$(pwd) — venv path will be wrong"; exit 1; }

python3.11 -m venv .venv
source .venv/bin/activate
pip install -q --no-cache-dir --upgrade pip
pip install -q --no-cache-dir -e ".[pro]" || pip install -q --no-cache-dir -e ".[semgrep,rich]" || pip install -q --no-cache-dir -e .
echo "=== pip install done ==="

export HOME=/root GOPATH=/opt/MetricGuard/.go GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache
cd metricguard/scanners/deep_scan/go/analyzer && go build -o mg-go-ssa . 2>&1 || echo "WARN: Go SSA build failed"
cd /opt/MetricGuard

cd /opt/MetricGuard/metricguard/scanners/deep_scan/typescript
npm ci --include=dev --ignore-scripts --no-audit --no-fund --silent || { echo "ERROR: TS SSA npm ci failed"; exit 1; }
npm run build --silent || { echo "ERROR: TS SSA build failed"; exit 1; }
git diff --exit-code -- mg-ts-taint.js propagators.js sinks.js sources.js ts_type_checker.js || { echo "ERROR: generated TS SSA JavaScript differs from the pinned commit"; exit 1; }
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
export MG_JAVA_AUTO_RESOLVE_DEPS=1
echo "=== Engine ready: \$(metricguard --version) ==="

# ── Clone only this shard's repos ──────────────────────────────────
SHARD_REPOS=(
${SHARD_REPO_LIST})

COLLISION_NAMES="cli core kit sdk-go serve server"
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

echo "=== Starting Remaining-Corpus shard S${SHARD} scan ==="
su - ec2-user -c "cd /opt/MetricGuard && source .venv/bin/activate && export PATH=/usr/local/go/bin:\$PATH GOMODCACHE=/opt/MetricGuard/.gomodcache GOCACHE=/opt/MetricGuard/.gocache FORCE_COLOR=1 FORCE_TERMINAL=1 TERM=xterm-256color TZ=Asia/Jerusalem MG_JAVA_AUTO_RESOLVE_DEPS=1 MG_JAVA_MAVEN_TIMEOUT=2400 && ${V8_ENV_PREFIX}${R934_ENV_PREFIX}MG_FORCE_ENTERPRISE=1 MG_SCAN_ROUND=${ROUND} MG_SCAN_TIMEOUT=${SCAN_TIMEOUT} script -qfc 'bash scripts/oss_scan_simple.sh ${WORKERS}' /dev/null"
SCAN_EXIT=\$?
echo "=== Scan exit: \${SCAN_EXIT} ==="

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
if [ -f /tmp/repo_shas.json ]; then
  aws s3 cp /tmp/repo_shas.json ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/repo_shas.json --region ${REGION}
fi
aws s3 cp /tmp/shard_done ${S3_BUCKET}/${ROUND}/shard-S${SHARD}/_DONE --region ${REGION}

echo "=== Remaining-Corpus Shard S${SHARD} COMPLETE — shutting down ==="
shutdown -h now
USERDATA_EOF
)

  USER_DATA_BYTES=$(printf '%s' "$USER_DATA" | LC_ALL=C wc -c | tr -d '[:space:]')
  echo "  User data: ${USER_DATA_BYTES}/${USER_DATA_LIMIT_BYTES} bytes (budget ${USER_DATA_BUDGET_BYTES})"
  if [ "$USER_DATA_BYTES" -gt "$USER_DATA_BUDGET_BYTES" ]; then
    echo "ERROR: shard S${SHARD} user data exceeds its ${USER_DATA_BUDGET_BYTES}-byte budget (${USER_DATA_BYTES})." >&2
    exit 2
  fi
  if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
    continue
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
    --block-device-mappings "[{\"DeviceName\":\"/dev/xvda\",\"Ebs\":{\"VolumeSize\":${DISK_SIZE},\"VolumeType\":\"gp3\",\"Iops\":6000,\"Throughput\":400}}]" \
    --user-data "$USER_DATA" \
    --instance-initiated-shutdown-behavior terminate \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-active-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=remaining-corpus}]" \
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

if [ "$VALIDATE_USER_DATA_ONLY" = "1" ]; then
  echo "All remaining-corpus user-data payloads fit their ${USER_DATA_BUDGET_BYTES}-byte budget."
  exit 0
fi

[ ${#FAILED_SHARDS[@]} -gt 0 ] && echo "WARNING: ${#FAILED_SHARDS[@]} shards failed: ${FAILED_SHARDS[*]}"

echo ""
echo "All ${NUM_SHARDS} Remaining-Corpus instances launched. Waiting for IPs..."
sleep 15

mkdir -p "${HOME}/.metricguard"
cat > "${HOME}/.metricguard/current_scan" <<SIDECAR_EOF
ROUND=${ROUND}
REGION=${REGION}
KEY_NAME=${KEY_NAME}
NUM_SHARDS=${NUM_SHARDS}
SIDECAR_EOF
echo "Wrote ${HOME}/.metricguard/current_scan (used by .vscode/tasks.json — Tail All Shards)"

HOURLY=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60" | bc))
TOTAL=$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.60 * 4.0" | bc))
echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Remaining Corpus (${NUM_SHARDS} shards, ${TOTAL_REPOS} repos)"
echo "  ${INSTANCE_TYPE} (64 vCPU, 128GB ARM64)"
echo "  Cost: ~\$0.60/hr × ${NUM_SHARDS} shards = ~\$${HOURLY}/hr | ~\$${TOTAL} total (4hr est.)"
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
echo "Check done:  aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Pull reports (JSON + executive .md + logs):"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --exclude '*_executive.md' --region ${REGION}"
echo "  aws s3 sync ${S3_BUCKET}/${ROUND}/ Reports/scans/${ROUND}/ --region ${REGION}"
echo "Terminate:   aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
