#!/usr/bin/env bash
# Clone all Wave 4 repos (186 repos) into repos4/
# Usage: bash scripts/ec2/clone_all_4.sh
# Skips repos already cloned. Safe to re-run.

set -uo pipefail

REPOS=(
  # === Go — cloud SDKs ===
  "https://github.com/aws/aws-sdk-go.git"
  "https://github.com/aws/aws-sdk-go-v2.git"

  # === Go — microservices / frameworks ===
  "https://github.com/go-kratos/kratos.git"
  "https://github.com/gorilla/websocket.git"
  "https://github.com/inetaf/tcpproxy.git"
  "https://github.com/luraproject/lura.git"
  "https://github.com/envoyproxy/go-control-plane.git"
  "https://github.com/bufbuild/connect-go.git"

  # === Go — messaging / data ===
  "https://github.com/Shopify/sarama.git"
  "https://github.com/confluentinc/confluent-kafka-go.git"
  "https://github.com/go-redis/redis.git"
  "https://github.com/apache/dubbo-go.git"
  "https://github.com/apache/rocketmq-client-go.git"
  "https://github.com/hibiken/asynq.git"
  "https://github.com/google/go-cloud.git"

  # === Go — infrastructure / tooling ===
  "https://github.com/hashicorp/go-plugin.git"
  "https://github.com/oapi-codegen/oapi-codegen.git"
  "https://github.com/steebchen/prisma-client-go.git"
  "https://github.com/uber-go/ratelimit.git"
  "https://github.com/reugn/go-quartz.git"
  "https://github.com/panjf2000/ants.git"
  "https://github.com/robfig/cron.git"
  "https://github.com/knadh/koanf.git"
  "https://github.com/PagerDuty/go-pagerduty.git"
  "https://github.com/FerretDB/FerretDB.git"
  "https://github.com/spf13/afero.git"
  "https://github.com/uber-go/goleak.git"
  "https://github.com/google/cel-go.git"
  "https://github.com/emicklei/go-restful.git"

  # === Go — API / payment / communication SDKs ===
  "https://github.com/stripe/stripe-go.git"
  "https://github.com/twilio/twilio-go.git"
  "https://github.com/slack-go/slack.git"
  "https://github.com/bwmarrin/discordgo.git"

  # === Go — security / linting (FP-test) ===
  "https://github.com/securego/gosec.git"
  "https://github.com/dominikh/go-tools.git"
  "https://github.com/google/wire.git"
  "https://github.com/go-task/task.git"

  # === Go — APM / error-tracking SDKs (4B) ===
  "https://github.com/getsentry/sentry-go.git"
  "https://github.com/newrelic/go-agent.git"
  "https://github.com/honeycombio/beeline-go.git"
  "https://github.com/elastic/apm-agent-go.git"
  "https://github.com/elastic/go-elasticsearch.git"
  "https://github.com/signalfx/signalfx-go-tracing.git"
  "https://github.com/DataDog/datadog-go.git"
  "https://github.com/circonus-labs/circonus-unified-agent.git"
  "https://github.com/jaegertracing/jaeger-client-go.git"
  "https://github.com/rollbar/rollbar-go.git"
  "https://github.com/cloudflare/cloudflared.git"

  # === Go — small focused libraries (4B) ===
  "https://github.com/riverqueue/river.git"
  "https://github.com/thanos-io/objstore.git"
  "https://github.com/charmbracelet/log.git"
  "https://github.com/alexliesenfeld/health.git"
  "https://github.com/kube-logging/logging-operator.git"
  "https://github.com/palantir/conjure-go.git"
  "https://github.com/go-playground/validator.git"

  # === Python — ML serving / MLOps ===
  "https://github.com/jina-ai/jina.git"
  "https://github.com/milvus-io/pymilvus.git"
  "https://github.com/langchain-ai/langchain-experimental.git"
  "https://github.com/pytorch/serve.git"
  "https://github.com/bentoml/BentoML.git"

  # === Python — observability / APM SDKs ===
  "https://github.com/honeycombio/beeline-python.git"
  "https://github.com/confident-ai/deepeval.git"
  "https://github.com/giskard-ai/giskard.git"
  "https://github.com/whylabs/whylogs.git"
  "https://github.com/elastic/elasticsearch-py.git"
  "https://github.com/traceloop/openllmetry.git"

  # === Python — LLM / vector retrieval ===
  "https://github.com/stanfordnlp/dspy.git"
  "https://github.com/marqo-ai/marqo.git"
  "https://github.com/vespa-engine/pyvespa.git"
  "https://github.com/unstructured-io/unstructured.git"

  # === Python — async DB / ODM ===
  "https://github.com/mongodb/motor.git"
  "https://github.com/roman-right/beanie.git"
  "https://github.com/cloud-custodian/cloud-custodian.git"

  # === Python — AI observability (4B) ===
  "https://github.com/agentops-ai/agentops.git"
  "https://github.com/phospho-app/phospho.git"
  "https://github.com/mem0ai/mem0.git"
  "https://github.com/cossacklabs/acra.git"

  # === Java — CDC / streaming ===
  "https://github.com/alibaba/canal.git"
  "https://github.com/apache/curator.git"

  # === Java — network / cache frameworks ===
  "https://github.com/ben-manes/caffeine.git"

  # === Java — microservices / RPC ===
  "https://github.com/eclipse-vertx/vert.x.git"
  "https://github.com/aerospike/aerospike-client-java.git"
  "https://github.com/grafana/jfr-parser.git"
  "https://github.com/graphql-java/graphql-java.git"
  "https://github.com/graphql-java/graphql-java-spring.git"

  # === Java — Alibaba ===
  "https://github.com/alibaba/fastjson.git"

  # === Java — DI / testing (FP-test) ===
  "https://github.com/google/guice.git"
  "https://github.com/apache/commons-pool.git"
  "https://github.com/javaparser/javaparser.git"
  "https://github.com/google/truth.git"

  # === Java — security / servers (4B) ===
  "https://github.com/apache/shiro.git"
  "https://github.com/undertow-io/undertow.git"

  # === Java — distributed tracing SDKs (4B) ===
  "https://github.com/openzipkin/brave.git"
  "https://github.com/signalfx/signalfx-java.git"
  "https://github.com/eclipse/microprofile-metrics.git"

  # === Java — security scanning (FP-test, 4B) ===
  "https://github.com/jeremylong/DependencyCheck.git"

  # === C# — enterprise architecture ===
  "https://github.com/dotnet-architecture/eShopOnContainers.git"
  "https://github.com/Cysharp/MagicOnion.git"
  "https://github.com/NServiceBus/NServiceBus.git"
  "https://github.com/microsoft/ApplicationInsights-dotnet.git"
  "https://github.com/SteeltoeOSS/Steeltoe.git"

  # === C# — data / persistence ===
  "https://github.com/SQLStreamStore/SqlStreamStore.git"
  "https://github.com/elastic/elasticsearch-net.git"
  "https://github.com/neo4j/neo4j-dotnet-driver.git"
  "https://github.com/StackExchange/Dapper.git"

  # === C# — logging / configuration ===
  "https://github.com/serilog/serilog-sinks-console.git"
  "https://github.com/serilog/serilog-settings-configuration.git"
  "https://github.com/ardalis/CleanArchitecture.git"
  "https://github.com/Coravel/Coravel.git"
  "https://github.com/dotnet-architecture/eShopOnWeb.git"
  "https://github.com/CarterCommunity/Carter.git"
  "https://github.com/Polly-Contrib/WaitAndRetry.git"

  # === C# — data / DB (4B) ===
  "https://github.com/JasperFx/marten.git"
  "https://github.com/dotnet/SqlClient.git"

  # === C# — CLI / validation (FP-test, 4B) ===
  "https://github.com/spectreconsole/spectre.console.git"
  "https://github.com/mayuki/Cocona.git"

  # === TypeScript — logging / APM / observability ===
  "https://github.com/mcollina/pino.git"
  "https://github.com/getsentry/sentry-javascript.git"
  "https://github.com/highlight/highlight.git"
  "https://github.com/grafana/grafana-foundation-sdk.git"

  # === TypeScript — APIs / platforms ===
  "https://github.com/socketio/engine.io.git"
  "https://github.com/fastify/under-pressure.git"
  "https://github.com/metriport/metriport.git"
  "https://github.com/windmill-labs/windmill.git"
  "https://github.com/activepieces/activepieces.git"
  "https://github.com/Infisical/infisical.git"
  "https://github.com/hatchet-dev/hatchet.git"
  "https://github.com/dittofeed/dittofeed.git"
  "https://github.com/laudspeaker/laudspeaker.git"
  "https://github.com/sst/sst.git"
  "https://github.com/elysiajs/elysia.git"
  "https://github.com/nhost/nhost.git"

  # === TypeScript — ORM / auth SDKs ===
  "https://github.com/mikro-orm/mikro-orm.git"
  "https://github.com/nestjs/throttler.git"
  "https://github.com/clerk/javascript.git"
  "https://github.com/meilisearch/meilisearch-js.git"
  "https://github.com/Effect-TS/effect.git"

  # === TypeScript — FP-test (UI / state / functional) ===
  "https://github.com/colinhacks/zod.git"
  "https://github.com/reduxjs/redux.git"
  "https://github.com/mrdoob/three.js.git"
  "https://github.com/TanStack/router.git"
  "https://github.com/shadcn-ui/ui.git"
  "https://github.com/visionmedia/debug.git"
  "https://github.com/facebook/draft-js.git"
  "https://github.com/ueberdosis/tiptap.git"
  "https://github.com/fp-ts/fp-ts.git"

  # === TypeScript — observability / analytics platforms (4B) ===
  "https://github.com/s-r-x/bull-monitor.git"
  "https://github.com/aptabase/aptabase.git"
  "https://github.com/logto-io/logto.git"
  "https://github.com/baptisteArno/typebot.io.git"
  "https://github.com/cerbos/cerbos-sdk-node.git"

  # === TypeScript — UI / functional (FP-test, 4B) ===
  "https://github.com/tremorlabs/tremor.git"
  "https://github.com/emilkowalski/sonner.git"
  "https://github.com/tinyhttp/tinyhttp.git"

  # === Rust — async / networking / observability ===
  "https://github.com/tokio-rs/tokio-metrics.git"
  "https://github.com/async-graphql/async-graphql.git"
  "https://github.com/metrics-rs/metrics.git"
  "https://github.com/shuttle-hq/shuttle.git"
  "https://github.com/loco-rs/loco.git"
  "https://github.com/poem-web/poem.git"
  "https://github.com/seanmonstar/warp.git"

  # === Rust — config / meta (FP-test) ===
  "https://github.com/nickel-lang/nickel.git"

  # === Rust — profiling / toolchain (4B) ===
  "https://github.com/tikv/pprof-rs.git"
  "https://github.com/Byron/gitoxide.git"
  "https://github.com/mozilla/sccache.git"

  # === Data streaming / CDC ===
  "https://github.com/redpanda-data/connect.git"
  "https://github.com/apache/pekko-http.git"
  "https://github.com/emitter-io/emitter.git"
  "https://github.com/open-feature/open-feature-operator.git"

  # === Ruby ===
  "https://github.com/dry-rb/dry-monitor.git"
  "https://github.com/trailblazer/trailblazer.git"
  "https://github.com/ankane/ahoy.git"
  "https://github.com/ankane/blazer.git"
  "https://github.com/faye/faye.git"

  # === PHP ===
  "https://github.com/php-enqueue/enqueue-dev.git"
  "https://github.com/symfony/messenger.git"
  "https://github.com/spatie/laravel-health.git"
  "https://github.com/spiral/roadrunner-laravel.git"

  # === Elixir ===
  "https://github.com/surface-ui/surface.git"
  "https://github.com/elixir-lang/gen_stage.git"

  # === HCL / Terraform ===
  "https://github.com/cloudposse/terraform-aws-eks-cluster.git"
  "https://github.com/terraform-aws-modules/terraform-aws-rds.git"
  "https://github.com/terraform-aws-modules/terraform-aws-alb.git"

  # === Kotlin (FP-test) ===
  "https://github.com/mockk/mockk.git"

  # === Scala (FP-test) ===
  "https://github.com/scalameta/scalameta.git"

  # === PHP — feature flags (4B) ===
  "https://github.com/laravel/pennant.git"
)

# Basenames that need org-prefix to avoid directory conflicts.
COLLISION_NAMES="health log connect serve surface messenger sdk framework"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPOS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)/repos4"
mkdir -p "$REPOS_DIR"

total=${#REPOS[@]}
echo "Cloning $total Wave 4 repositories into: $REPOS_DIR"
echo ""

cloned=0
skipped=0
failed=0

for url in "${REPOS[@]}"; do
  name=$(basename "$url" .git)

  # Apply org-prefix for collision names.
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
