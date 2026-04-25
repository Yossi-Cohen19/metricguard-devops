#!/bin/bash
# ──────────────────────────────────────────────────────────────────
# MetricGuard — Wave 3 OSS Scan (390 repos)
# Sources: scripts/more_repos_3.txt (NEW_REPOS_4 through NEW_REPOS_9)
# Languages: Go, Java, C#, Python, TypeScript, Rust, C++, Scala,
#            Kotlin, Swift, Elixir, Lua, Ruby, PHP, Dart, HCL, SQL
# Uses c7g.12xlarge (48 vCPU, 96GB RAM) — ARM64 Graviton3
# 25 shards × 48 vCPU = 1200 vCPU total
# Workers: 45 per shard
# Est. wall time: ~3-6hr (wide range — shards S23/S24 have heavy C++)
# Known heavy shards (post-R65 rebalance):
#   S1  otel-java-instrumentation (from S8), S7 OpenSearch (from S8)
#   S3  camunda (from S10), S4 hazelcast-jet (from S11)
#   S13 spring-cloud-aws (from S9), S15 infinispan (from S11)
#   S16 spring-cloud-config (from S9), S19 reactor-core (from S10)
#   S5  (idx 68-84):  cosmos-sdk + ethereum/go-ethereum (large Go)
#   S20 (idx 323-339): sourcegraph (very large Go)
#   S23 (idx 372-387): grpc/grpc + proxygen + brpc (heavy C++) — canvas-lms removed
#   S24 (idx 388-403): scylladb + yugabyte-db + redpanda + duckdb (very heavy C++)
# Usage: bash scripts/ec2/open_ec2_wave3_scan.sh [round_number]
# ──────────────────────────────────────────────────────────────────
set -uo pipefail

INSTANCE_TYPE="c7g.12xlarge"   # 48 vCPU, 96GB RAM, ARM64 Graviton3
KEY_NAME="metricguard-benchmark"
SUBNET_ID="subnet-REDACTED00000001"   # metricguard-staging-public-us-east-1a
REGION="us-east-1"
NUM_SHARDS=25  # 25 shards × 48 vCPU = 1200 vCPU
WORKERS=45                     # 48 cores, 45 parallel scan workers
S3_BUCKET="s3://metricguard-mega-scans-REDACTED"
ROUND="${1:-${MG_SCAN_ROUND:-round64}}"
SCAN_TIMEOUT=7200              # 2 hours per repo (needed for large C++ repos)
DISK_SIZE=400                  # 400GB

# ──────────────────────────────────────────────────────────────────
# 390 repos across 25 shards
# Sources: more_repos_3.txt (NEW_REPOS_4 through NEW_REPOS_9)
# ──────────────────────────────────────────────────────────────────
REPOS=(
  # S1 (16 repos) — Go: APM agents + otel-java-instrumentation (from S8)
  "https://github.com/DataDog/dd-trace-go.git"
  "https://github.com/Netflix/spectator-go.git"
  "https://github.com/atlassian/gostatsd.git"
  "https://github.com/lindb/lindb.git"
  "https://github.com/open-telemetry/opamp-go.git"
  "https://github.com/open-telemetry/otel-arrow.git"
  "https://github.com/open-telemetry/opentelemetry-helm-charts.git"
  "https://github.com/influxdata/flux.git"
  "https://github.com/slok/sloth.git"
  "https://github.com/grafana/xk6-output-prometheus-remote.git"
  "https://github.com/grafana/faro-web-sdk.git"
  "https://github.com/grafana/xk6-browser.git"
  "https://github.com/grafana/xk6-sql.git"
  "https://github.com/grafana/plugin-validator.git"
  "https://github.com/open-telemetry/opentelemetry-java-instrumentation.git"
  "https://github.com/grafana/grafana-operator.git"

  # S2 (15 repos) — Go: Grafana tooling + service meshes
  "https://github.com/pyroscope-io/pyroscope.git"
  "https://github.com/cloudwego/kitex.git"
  "https://github.com/cloudwego/hertz.git"
  "https://github.com/zalando/skipper.git"
  "https://github.com/wundergraph/cosmo.git"
  "https://github.com/emissary-ingress/emissary.git"
  "https://github.com/centrifugal/centrifugo.git"
  "https://github.com/oauth2-proxy/oauth2-proxy.git"
  "https://github.com/buger/goreplay.git"
  "https://github.com/xtls/xray-core.git"
  "https://github.com/gravitational/teleport.git"
  "https://github.com/projectcontour/contour.git"
  "https://github.com/kedacore/keda.git"
  "https://github.com/tektoncd/triggers.git"
  "https://github.com/kubernetes-sigs/cluster-api.git"

  # S3 (17 repos) — Go: K8s operators + camunda (from S10)
  "https://github.com/knative/eventing.git"
  "https://github.com/fluxcd/flagger.git"
  "https://github.com/fluxcd/flux.git"
  "https://github.com/rancher/fleet.git"
  "https://github.com/kubernetes/ingress-nginx.git"
  "https://github.com/kubernetes-sigs/external-dns.git"
  "https://github.com/kubernetes/apiserver.git"
  "https://github.com/kubernetes/client-go.git"
  "https://github.com/glasskube/glasskube.git"
  "https://github.com/openfga/openfga.git"
  "https://github.com/cerbos/cerbos.git"
  "https://github.com/loft-sh/loft.git"
  "https://github.com/runatlantis/atlantis.git"
  "https://github.com/kyverno/kyverno.git"
  "https://github.com/open-policy-agent/gatekeeper.git"
  "https://github.com/crossplane/provider-gcp.git"
  "https://github.com/camunda/camunda.git"

  # S4 (17 repos) — Go: K8s operators (cont) + observability + hazelcast-jet (from S11)
  "https://github.com/keptn/keptn.git"
  "https://github.com/kubeflow/training-operator.git"
  "https://github.com/jaegertracing/jaeger-operator.git"
  "https://github.com/akuity/kargo.git"
  "https://github.com/clastix/kamaji.git"
  "https://github.com/projectsveltos/sveltos.git"
  "https://github.com/meshery/meshery.git"
  "https://github.com/liqotech/liqo.git"
  "https://github.com/flipt-io/flipt.git"
  "https://github.com/open-feature/flagd.git"
  "https://github.com/open-feature/go-sdk.git"
  "https://github.com/crowdsecurity/crowdsec.git"
  "https://github.com/codenotary/immudb.git"
  "https://github.com/github/gh-ost.git"
  "https://github.com/concourse/concourse.git"
  "https://github.com/k0sproject/k0s.git"
  "https://github.com/hazelcast/hazelcast-jet.git"

  # S5 (13 repos) — Go: Observability + blockchain (HEAVY: cosmos-sdk + ethereum)
  "https://github.com/kubescape/kubescape.git"
  "https://github.com/kubecost/opencost.git"
  "https://github.com/infracost/infracost.git"
  "https://github.com/robusta-dev/robusta.git"
  "https://github.com/pixie-io/pixie.git"
  "https://github.com/permify/permify.git"
  "https://github.com/bytebase/bytebase.git"
  "https://github.com/temporalio/sdk-go.git"
  "https://github.com/cloudevents/sdk-go.git"
  "https://github.com/99designs/gqlgen.git"
  "https://github.com/cosmos/cosmos-sdk.git"
  "https://github.com/ethereum/go-ethereum.git"
  "https://github.com/hyperledger/fabric.git"

  # S6 (17 repos) — Go: Blockchain + identity + infra
  "https://github.com/ipfs/kubo.git"
  "https://github.com/ory/keto.git"
  "https://github.com/ory/oathkeeper.git"
  "https://github.com/ory/hydra.git"
  "https://github.com/ory/fosite.git"
  "https://github.com/photoprism/photoprism.git"
  "https://github.com/rclone/rclone.git"
  "https://github.com/moby/buildkit.git"
  "https://github.com/containerd/nerdctl.git"
  "https://github.com/google/gvisor.git"
  "https://github.com/asim/go-micro.git"
  "https://github.com/gotify/server.git"
  "https://github.com/miekg/dns.git"
  "https://github.com/trufflesecurity/trufflehog.git"
  "https://github.com/tsenart/vegeta.git"
  "https://github.com/bojand/ghz.git"
  "https://github.com/uber-go/fx.git"

  # S7 (17 repos) — Go: FP-test utilities + OpenSearch (from S8)
  "https://github.com/uber-go/dig.git"
  "https://github.com/golang-migrate/migrate.git"
  "https://github.com/pressly/goose.git"
  "https://github.com/jmoiron/sqlx.git"
  "https://github.com/volatiletech/sqlboiler.git"
  "https://github.com/sqlc-dev/sqlc.git"
  "https://github.com/swaggo/swag.git"
  "https://github.com/opensearch-project/OpenSearch.git"
  "https://github.com/google/pprof.git"
  "https://github.com/derailed/k9s.git"
  "https://github.com/kubernetes/kompose.git"
  "https://github.com/kubernetes-sigs/kind.git"
  "https://github.com/tailscale/tailscale.git"
  "https://github.com/ent/ent.git"
  "https://github.com/hashicorp/nomad-autoscaler.git"
  "https://github.com/charmbracelet/bubbletea.git"
  "https://github.com/open-telemetry/opentelemetry-java-contrib.git"

  # S8 (17 repos) — Java: APM + distributed (otel-instrumentation→S1, OpenSearch→S7)
  "https://github.com/grafana/scenes.git"
  "https://github.com/Netflix/spectator.git"
  "https://github.com/Netflix/archaius.git"
  "https://github.com/Netflix/mantis.git"
  "https://github.com/Netflix/concurrency-limits.git"
  "https://github.com/Netflix/Hystrix.git"
  "https://github.com/Netflix/ribbon.git"
  "https://github.com/brettwooldridge/HikariCP.git"
  "https://github.com/temporalio/sdk-java.git"
  "https://github.com/palantir/tritium.git"
  "https://github.com/seata/seata.git"
  "https://github.com/fullstorydev/grpcurl.git"
  "https://github.com/zalando/nakadi.git"
  "https://github.com/neo4j/neo4j.git"
  "https://github.com/ydb-platform/ydb.git"
  "https://github.com/crate/crate.git"
  "https://github.com/wso2/product-apim.git"

  # S9 (15 repos) — Java: Spring ecosystem (spring-cloud-config→S16, spring-cloud-aws→S13)
  "https://github.com/codecentric/spring-boot-admin.git"
  "https://github.com/spring-projects/spring-batch.git"
  "https://github.com/spring-projects/spring-integration.git"
  "https://github.com/spring-projects/spring-kafka.git"
  "https://github.com/spring-projects/spring-amqp.git"
  "https://github.com/spring-projects/spring-graphql.git"
  "https://github.com/spring-projects/spring-authorization-server.git"
  "https://github.com/spring-projects/spring-data-redis.git"
  "https://github.com/spring-projects/spring-data-mongodb.git"
  "https://github.com/spring-projects/spring-session.git"
  "https://github.com/gleam-lang/gleam.git"
  "https://github.com/oracle/helidon.git"
  "https://github.com/celery/kombu.git"
  "https://github.com/fabric8io/kubernetes-client.git"
  "https://github.com/sofastack/sofa-rpc.git"

  # S10 (17 repos) — Java: Enterprise frameworks (camunda→S3, reactor-core→S19)
  "https://github.com/sofastack/sofa-boot.git"
  "https://github.com/alibaba/arthas.git"
  "https://github.com/javalin/javalin.git"
  "https://github.com/jooby-project/jooby.git"
  "https://github.com/quartz-scheduler/quartz.git"
  "https://github.com/aws-controllers-k8s/community.git"
  "https://github.com/camunda/zeebe.git"
  "https://github.com/dropwizard/metrics.git"
  "https://github.com/ReactiveX/RxJava.git"
  "https://github.com/roadrunner-server/roadrunner.git"
  "https://github.com/apache/activemq.git"
  "https://github.com/apache/camel-k.git"
  "https://github.com/apache/kyuubi.git"
  "https://github.com/apache/hudi.git"
  "https://github.com/apache/rocketmq-connect.git"
  "https://github.com/apache/geode.git"
  "https://github.com/confluentinc/kafka-streams-examples.git"

  # S11 (15 repos) — Java: Messaging + Netflix OSS (infinispan→S15, hazelcast-jet→S4)
  "https://github.com/confluentinc/schema-registry.git"
  "https://github.com/strimzi/strimzi-kafka-operator.git"
  "https://github.com/netbirdio/netbird.git"
  "https://github.com/google/zx.git"
  "https://github.com/eclipse/ditto.git"
  "https://github.com/eclipse/che.git"
  "https://github.com/openhab/openhab-core.git"
  "https://github.com/smallrye/smallrye-mutiny.git"
  "https://github.com/springdoc/springdoc-openapi.git"
  "https://github.com/vert-x3/vertx-examples.git"
  "https://github.com/Netflix/atlas.git"
  "https://github.com/Netflix/servo.git"
  "https://github.com/Netflix/edda.git"
  "https://github.com/Netflix/genie.git"
  "https://github.com/dotnet/orleans.git"

  # S12 (16 repos) — C#: Enterprise + web frameworks
  "https://github.com/ServiceStack/ServiceStack.git"
  "https://github.com/aspnetboilerplate/aspnetboilerplate.git"
  "https://github.com/domaindrivendev/Swashbuckle.AspNetCore.git"
  "https://github.com/RicoSuter/NSwag.git"
  "https://github.com/npgsql/efcore.pg.git"
  "https://github.com/mysql-net/MySqlConnector.git"
  "https://github.com/PomeloFoundation/Pomelo.EntityFrameworkCore.MySql.git"
  "https://github.com/nhibernate/nhibernate-core.git"
  "https://github.com/litedb-org/LiteDB.git"
  "https://github.com/Azure/azure-webjobs-sdk.git"
  "https://github.com/Azure/azure-functions-dotnet-worker.git"
  "https://github.com/aws/aws-lambda-dotnet.git"
  "https://github.com/micronaut-projects/micronaut-gradle-plugin.git"
  "https://github.com/langfuse/langfuse.git"
  "https://github.com/traceloop/openllmetry.git"
  "https://github.com/pydantic/logfire.git"

  # S13 (17 repos) — Python: LLM observability + ML platforms + spring-cloud-aws (from S9)
  "https://github.com/BerriAI/litellm.git"
  "https://github.com/microsoft/promptflow.git"
  "https://github.com/Netflix/spectator-py.git"
  "https://github.com/temporalio/sdk-python.git"
  "https://github.com/determined-ai/determined.git"
  "https://github.com/voxel51/fiftyone.git"
  "https://github.com/clearml/clearml.git"
  "https://github.com/skypilot-org/skypilot.git"
  "https://github.com/optuna/optuna.git"
  "https://github.com/lightning-ai/torchmetrics.git"
  "https://github.com/kubeflow/pipelines.git"
  "https://github.com/huggingface/diffusers.git"
  "https://github.com/modal-labs/modal-client.git"
  "https://github.com/lm-sys/FastChat.git"
  "https://github.com/AUTOMATIC1111/stable-diffusion-webui.git"
  "https://github.com/RasaHQ/rasa.git"
  "https://github.com/awspring/spring-cloud-aws.git"

  # S14 (17 repos) — Python: Backend + TypeScript APM + TS backend
  "https://github.com/mitmproxy/mitmproxy.git"
  "https://github.com/plotly/plotly.py.git"
  "https://github.com/python-telegram-bot/python-telegram-bot.git"
  "https://github.com/Rapptz/discord.py.git"
  "https://github.com/paramiko/paramiko.git"
  "https://github.com/fabric/fabric.git"
  "https://github.com/DataDog/dd-trace-js.git"
  "https://github.com/autometrics-dev/autometrics-ts.git"
  "https://github.com/artilleryio/artillery.git"
  "https://github.com/immich-app/immich.git"
  "https://github.com/documenso/documenso.git"
  "https://github.com/dubinc/dub.git"
  "https://github.com/automatisch/automatisch.git"
  "https://github.com/refinedev/refine.git"
  "https://github.com/tinacms/tinacms.git"
  "https://github.com/decaporg/decap-cms.git"
  "https://github.com/blitz-js/blitz.git"

  # S15 (14 repos) — TypeScript: Backend platforms + infinispan (from S11)
  "https://github.com/wasp-lang/wasp.git"
  "https://github.com/meteor/meteor.git"
  "https://github.com/typestack/routing-controllers.git"
  "https://github.com/supabase/supabase-js.git"
  "https://github.com/aws-amplify/amplify-js.git"
  "https://github.com/firebase/firebase-js-sdk.git"
  "https://github.com/nextauthjs/next-auth.git"
  "https://github.com/lucia-auth/lucia.git"
  "https://github.com/axios/axios.git"
  "https://github.com/node-fetch/node-fetch.git"
  "https://github.com/infinispan/infinispan.git"
  "https://github.com/open-telemetry/opentelemetry-rust.git"
  "https://github.com/autometrics-dev/autometrics-rs.git"
  "https://github.com/tokio-rs/tracing.git"

  # S16 (16 repos) — Rust: Frameworks + runtimes + C++ OTel + Scala/Kotlin + spring-cloud-config (from S9)
  "https://github.com/apollographql/router.git"
  "https://github.com/dioxuslabs/dioxus.git"
  "https://github.com/leptos-rs/leptos.git"
  "https://github.com/wasmerio/wasmer.git"
  "https://github.com/bytecodealliance/wasmtime.git"
  "https://github.com/zellij-org/zellij.git"
  "https://github.com/open-telemetry/opentelemetry-cpp.git"
  "https://github.com/akka/akka-http.git"
  "https://github.com/http4s/http4s.git"
  "https://github.com/typelevel/cats.git"
  "https://github.com/circe/circe.git"
  "https://github.com/google/ksp.git"
  "https://github.com/JetBrains/compose-multiplatform.git"
  "https://github.com/reactivex/rxkotlin.git"
  "https://github.com/isar-community/isar.git"
  "https://github.com/hivedb/hive.git"

  # S17 (17 repos) — FP-test: Python data science + Ruby + TS/JS build tools
  "https://github.com/matplotlib/matplotlib.git"
  "https://github.com/numpy/numpy.git"
  "https://github.com/scipy/scipy.git"
  "https://github.com/pandas-dev/pandas.git"
  "https://github.com/jupyter/notebook.git"
  "https://github.com/mwaskom/seaborn.git"
  "https://github.com/flippercloud/flipper.git"
  "https://github.com/puma/puma.git"
  "https://github.com/forem/forem.git"
  "https://github.com/yiisoft/yii2.git"
  "https://github.com/evanw/esbuild.git"
  "https://github.com/parcel-bundler/parcel.git"
  "https://github.com/lerna/lerna.git"
  "https://github.com/nrwl/nx.git"
  "https://github.com/pmndrs/react-spring.git"
  "https://github.com/framer/motion.git"
  "https://github.com/radix-ui/primitives.git"

  # S18 (15 repos) — FP-test + app platforms + missing languages (Elixir, Lua, Swift)
  "https://github.com/solidjs/solid-start.git"
  "https://github.com/APITable/apitable.git"
  "https://github.com/makeplane/plane.git"
  "https://github.com/ash-project/ash.git"
  "https://github.com/cabol/nebulex.git"
  "https://github.com/bitwalker/libcluster.git"
  "https://github.com/nerves-hub/nerves_hub_web.git"
  "https://github.com/apache/apisix.git"
  "https://github.com/3scale/apicast.git"
  "https://github.com/openresty/openresty.git"
  "https://github.com/leafo/lapis.git"
  "https://github.com/ledgetech/lua-resty-http.git"
  "https://github.com/vapor/vapor.git"
  "https://github.com/hummingbird-project/hummingbird.git"
  "https://github.com/apple/swift-metrics.git"

  # S19 (16 repos) — Swift + Kotlin + Scala + Groovy + HCL + PHP + reactor-core (from S10)
  "https://github.com/apple/swift-distributed-actors.git"
  "https://github.com/soto-project/soto.git"
  "https://github.com/grpc/grpc-swift.git"
  "https://github.com/swift-server/async-http-client.git"
  "https://github.com/swift-server/swift-aws-lambda-runtime.git"
  "https://github.com/arrow-kt/arrow.git"
  "https://github.com/JetBrains/Exposed.git"
  "https://github.com/kotlin-orm/ktorm.git"
  "https://github.com/lagom/lagom.git"
  "https://github.com/akka/akka-grpc.git"
  "https://github.com/scalapb/ScalaPB.git"
  "https://github.com/tpolecat/skunk.git"
  "https://github.com/grails/grails-core.git"
  "https://github.com/hashicorp/terraform-provider-datadog.git"
  "https://github.com/grafana/terraform-provider-grafana.git"
  "https://github.com/newrelic/terraform-provider-newrelic.git"

  # S20 (13 repos) — PHP + Go extended (HEAVY: sourcegraph)
  "https://github.com/php-pm/php-pm.git"
  "https://github.com/kubernetes-sigs/aws-load-balancer-controller.git"
  "https://github.com/coder/coder.git"
  "https://github.com/envoyproxy/gateway.git"
  "https://github.com/solo-io/gloo.git"
  "https://github.com/weaveworks/weave-gitops.git"
  "https://github.com/authzed/spicedb.git"
  "https://github.com/twitchtv/twirp.git"
  "https://github.com/planetscale/vitess-operator.git"
  "https://github.com/nsqio/nsq.git"
  "https://github.com/istio/proxy.git"
  "https://github.com/dragonflydb/dragonfly.git"
  "https://github.com/elastic/apm-agent-python.git"

  # S21 (15 repos) — Python: APM + TS/JS microservices + Java APM + C# identity
  "https://github.com/triton-inference-server/server.git"
  "https://github.com/kserve/kserve.git"
  "https://github.com/DataDog/datadogpy.git"
  "https://github.com/getsentry/relay.git"
  "https://github.com/getsentry/snuba.git"
  "https://github.com/sanic-org/sanic.git"
  "https://github.com/zalando/connexion.git"
  "https://github.com/python-attrs/attrs.git"
  "https://github.com/moleculerjs/moleculer.git"
  "https://github.com/parse-community/parse-server.git"
  "https://github.com/mercurius-js/mercurius.git"
  "https://github.com/hapijs/hapi.git"
  "https://github.com/spring-cloud/spring-cloud-gateway.git"
  "https://github.com/DataDog/dd-trace-java.git"
  "https://github.com/newrelic/newrelic-java-agent.git"

  # S22 (15 repos) — Java APM + C# identity + Rust blockchain + Kotlin/Scala
  "https://github.com/neo4j/neo4j-java-driver.git"
  "https://github.com/openiddict/openiddict-core.git"
  "https://github.com/DapperLib/Dapper.git"
  "https://github.com/tikv/pd.git"
  "https://github.com/datafuselabs/databend.git"
  "https://github.com/paritytech/substrate.git"
  "https://github.com/paritytech/polkadot.git"
  "https://github.com/paradigmxyz/reth.git"
  "https://github.com/sigp/lighthouse.git"
  "https://github.com/http4k/http4k.git"
  "https://github.com/karafka/karafka.git"
  "https://github.com/karafka/waterdrop.git"
  "https://github.com/akka/alpakka-kafka.git"
  "https://github.com/zio/zio-http.git"
  "https://github.com/softwaremill/tapir.git"

  # S23 (14 repos) — Scala + Ruby + PHP + C++ (HEAVY: grpc/grpc + scylladb)
  "https://github.com/kamon-io/kamon.git"
  "https://github.com/typelevel/fs2.git"
  "https://github.com/sinatra/sinatra.git"
  "https://github.com/rack/rack.git"
  "https://github.com/socketry/falcon.git"
  "https://github.com/rubocop/rubocop.git"
  "https://github.com/amphp/amp.git"
  "https://github.com/hyperf/hyperf.git"
  "https://github.com/laravel/framework.git"
  "https://github.com/spiral/framework.git"
  "https://github.com/swoole/swoole.git"
  "https://github.com/reactphp/react.git"
  "https://github.com/grpc/grpc.git"
  "https://github.com/facebook/proxygen.git"

  # S24 (15 repos) — C++ heavy (HEAVY: scylladb + yugabyte + duckdb) + Elixir + Lua + Swift
  "https://github.com/scylladb/scylladb.git"
  "https://github.com/yugabyte/yugabyte-db.git"
  "https://github.com/redpanda-data/redpanda.git"
  "https://github.com/duckdb/duckdb.git"
  "https://github.com/abseil/abseil-cpp.git"
  "https://github.com/facebook/folly.git"
  "https://github.com/microsoft/onnxruntime.git"
  "https://github.com/supabase/realtime.git"
  "https://github.com/mtrudel/bandit.git"
  "https://github.com/ex-aws/ex_aws.git"
  "https://github.com/openresty/lua-nginx-module.git"
  "https://github.com/vapor/fluent.git"
  "https://github.com/vapor/queues.git"
  "https://github.com/apple/swift-distributed-tracing.git"
  "https://github.com/swift-server/RediStack.git"

  # S25 (14 repos) — Swift + Dart + HCL + Groovy + SQL
  "https://github.com/serverpod/serverpod.git"
  "https://github.com/apple/swift-log.git"
  "https://github.com/supabase/supabase-flutter.git"
  "https://github.com/hashicorp/terraform-provider-google.git"
  "https://github.com/hashicorp/terraform-provider-azurerm.git"
  "https://github.com/hashicorp/terraform-provider-kubernetes.git"
  "https://github.com/hashicorp/terraform-provider-helm.git"
  "https://github.com/hashicorp/terraform-provider-vault.git"
  "https://github.com/DataDog/terraform-provider-datadog.git"
  "https://github.com/mongodb/terraform-provider-mongodbatlas.git"
  "https://github.com/integrations/terraform-provider-github.git"
  "https://github.com/jenkinsci/prometheus-plugin.git"
  "https://github.com/getredash/redash.git"
  "https://github.com/timescale/promscale.git"
)

# Basenames that appear more than once and need org-prefix to avoid collisions
COLLISION_NAMES="server cli core kit sdk sdk-go analytics flux framework"

TOTAL_REPOS=${#REPOS[@]}
# 20 shards × 17 repos + 5 shards × 16 repos = 420
SHARD_SIZES=(16 15 17 17 13 17 17 17 15 17 15 16 17 17 14 16 17 15 16 13 15 15 14 15 14)
SHARD_STARTS=(0 16 31 48 65 78 95 112 129 144 161 176 192 209 226 240 256 273 288 304 317 332 347 361 376)

GIT_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "unknown")

echo "================================================================"
echo "  MetricGuard WAVE 3 Scan Launcher"
echo "  Commit:  ${GIT_COMMIT} (${GIT_BRANCH})"
echo "  ${TOTAL_REPOS} repos across ${NUM_SHARDS} shards"
echo "  Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB RAM, ARM64)"
echo "  Workers: ${WORKERS} | Timeout: ${SCAN_TIMEOUT}s/repo (2hr for heavy C++)"
echo "  S3 output: ${S3_BUCKET}/${ROUND}/"
echo "  Est. wall time: ~3-6hr (S23/S24 heavy C++ may run 6-8hr)"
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
exec > /var/log/metricguard-shard-S${SHARD}-w3.log 2>&1
set -x

echo "=== MetricGuard ${ROUND} — WAVE 3 Shard S${SHARD}/${NUM_SHARDS} (${SHARD_COUNT} repos) ==="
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

COLLISION_NAMES="server cli core kit sdk sdk-go analytics flux framework"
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
echo "=== Starting WAVE 3 shard S${SHARD} scan ==="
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

echo "=== WAVE 3 Shard S${SHARD} COMPLETE — shutting down ==="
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
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=metricguard-${ROUND}-w3-S${SHARD}},{Key=Round,Value=${ROUND}},{Key=Wave,Value=3}]" \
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
echo "All ${NUM_SHARDS} Wave 3 instances launched. Waiting for public IPs..."
sleep 15

echo ""
echo "================================================================"
echo "  MetricGuard ${ROUND} — Wave 3 (${NUM_SHARDS} shards)"
echo "  ${TOTAL_REPOS} repos | Instance: ${INSTANCE_TYPE} (48 vCPU, 96GB ARM64)"
echo "  Cost: ~\$0.45/hr each (spot) = ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45" | bc))/hr total"
echo "  Est. total cost: ~\$$(printf '%.2f' $(echo "${NUM_SHARDS} * 0.45 * 5" | bc)) (300min avg run)"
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
  echo "    Log: sudo tail -f /var/log/metricguard-shard-S${SHARD}-w3.log"
done

echo ""
echo "Tail live logs:"
for i in $(seq 0 $((ACTUAL_SHARDS - 1))); do
  SHARD=$((i + 1))
  echo "  Shard S${SHARD}: ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -o ServerAliveCountMax=10 -i ~/.ssh/${KEY_NAME}.pem ec2-user@${SHARD_IPS[$i]} \"sudo tail -f /var/log/metricguard-shard-S${SHARD}-w3.log\""
done

echo ""
echo "Check completion: aws s3 ls ${S3_BUCKET}/${ROUND}/ --recursive | grep _DONE"
echo "Manual terminate:  aws ec2 terminate-instances --region ${REGION} --instance-ids ${INSTANCE_IDS[*]}"
