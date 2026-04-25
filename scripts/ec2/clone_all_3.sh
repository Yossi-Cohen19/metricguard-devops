#!/usr/bin/env bash
# Clone all Wave 3 repos (411 repos) into repos3/
# Usage: bash scripts/ec2/clone_all_3.sh
# Skips repos already cloned. Safe to re-run.

set -uo pipefail

REPOS=(
  # === Go — APM agents, observability SDKs ===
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
  "https://github.com/grafana/xk6-output-kafka.git"
  "https://github.com/grafana/xk6-sql.git"
  "https://github.com/grafana/plugin-validator.git"
  "https://github.com/grafana/scenes.git"
  "https://github.com/grafana/grafana-operator.git"
  "https://github.com/pyroscope-io/pyroscope.git"

  # === Go — service meshes, gateways, proxies ===
  "https://github.com/cloudwego/kitex.git"
  "https://github.com/cloudwego/hertz.git"
  "https://github.com/mosn/mosn.git"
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
  "https://github.com/knative/eventing.git"
  "https://github.com/fluxcd/flagger.git"
  "https://github.com/fluxcd/flux.git"

  # === Go — K8s operators, controllers ===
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
  "https://github.com/aws-controllers-k8s/community.git"
  "https://github.com/keptn/keptn.git"
  "https://github.com/kubeflow/training-operator.git"
  "https://github.com/jaegertracing/jaeger-operator.git"
  "https://github.com/akuity/kargo.git"
  "https://github.com/clastix/kamaji.git"

  # === Go — identity, FP-test repos ===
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
  "https://github.com/netbirdio/netbird.git"
  "https://github.com/kubescape/kubescape.git"
  "https://github.com/kubecost/opencost.git"
  "https://github.com/infracost/infracost.git"
  "https://github.com/robusta-dev/robusta.git"
  "https://github.com/kubeshop/botkube.git"
  "https://github.com/pixie-io/pixie.git"
  "https://github.com/permify/permify.git"

  # === Go — databases, infra, blockchain ===
  "https://github.com/bytebase/bytebase.git"
  "https://github.com/parseablehq/parseable.git"
  "https://github.com/temporalio/sdk-go.git"
  "https://github.com/cloudevents/sdk-go.git"
  "https://github.com/99designs/gqlgen.git"
  "https://github.com/cosmos/cosmos-sdk.git"
  "https://github.com/ethereum/go-ethereum.git"
  "https://github.com/hyperledger/fabric.git"
  "https://github.com/ipfs/kubo.git"
  "https://github.com/ory/keto.git"
  "https://github.com/ory/oathkeeper.git"
  "https://github.com/ory/hydra.git"
  "https://github.com/ory/fosite.git"
  "https://github.com/photoprism/photoprism.git"
  "https://github.com/rclone/rclone.git"
  "https://github.com/moby/buildkit.git"
  "https://github.com/containerd/nerdctl.git"

  # === Go — FP-test repos, utilities, extended ===
  "https://github.com/google/gvisor.git"
  "https://github.com/asim/go-micro.git"
  "https://github.com/gotify/server.git"
  "https://github.com/miekg/dns.git"
  "https://github.com/trufflesecurity/trufflehog.git"
  "https://github.com/tsenart/vegeta.git"
  "https://github.com/bojand/ghz.git"
  "https://github.com/uber-go/fx.git"
  "https://github.com/uber-go/dig.git"
  "https://github.com/golang-migrate/migrate.git"
  "https://github.com/pressly/goose.git"
  "https://github.com/jmoiron/sqlx.git"
  "https://github.com/volatiletech/sqlboiler.git"
  "https://github.com/sqlc-dev/sqlc.git"
  "https://github.com/swaggo/swag.git"
  "https://github.com/fullstorydev/grpcurl.git"
  "https://github.com/google/pprof.git"
  "https://github.com/derailed/k9s.git"
  "https://github.com/kubernetes/kompose.git"

  # === Go — cloud native extended ===
  "https://github.com/kubernetes-sigs/kind.git"
  "https://github.com/tailscale/tailscale.git"
  "https://github.com/ent/ent.git"
  "https://github.com/hashicorp/nomad-autoscaler.git"
  "https://github.com/charmbracelet/bubbletea.git"

  # === Java — OTel, APM agents ===
  "https://github.com/open-telemetry/opentelemetry-java-contrib.git"
  "https://github.com/open-telemetry/opentelemetry-java-instrumentation.git"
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
  "https://github.com/opensearch-project/OpenSearch.git"
  "https://github.com/zalando/nakadi.git"
  "https://github.com/neo4j/neo4j.git"
  "https://github.com/ydb-platform/ydb.git"
  "https://github.com/crate/crate.git"
  "https://github.com/wso2/product-apim.git"

  # === Java — Spring ecosystem ===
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
  "https://github.com/spring-cloud/spring-cloud-config.git"
  "https://github.com/spring-cloud/spring-cloud-sleuth.git"
  "https://github.com/oracle/helidon.git"
  "https://github.com/awspring/spring-cloud-aws.git"
  "https://github.com/fabric8io/kubernetes-client.git"
  "https://github.com/sofastack/sofa-rpc.git"
  "https://github.com/sofastack/sofa-boot.git"
  "https://github.com/alibaba/arthas.git"

  # === Java — enterprise frameworks, messaging, Netflix OSS ===
  "https://github.com/javalin/javalin.git"
  "https://github.com/jooby-project/jooby.git"
  "https://github.com/quartz-scheduler/quartz.git"
  "https://github.com/camunda/camunda.git"
  "https://github.com/camunda/zeebe.git"
  "https://github.com/dropwizard/metrics.git"
  "https://github.com/ReactiveX/RxJava.git"
  "https://github.com/reactor/reactor-core.git"
  "https://github.com/apache/activemq.git"
  "https://github.com/apache/camel-k.git"
  "https://github.com/apache/kyuubi.git"
  "https://github.com/apache/hudi.git"
  "https://github.com/apache/rocketmq-connect.git"
  "https://github.com/apache/geode.git"
  "https://github.com/confluentinc/kafka-streams-examples.git"
  "https://github.com/confluentinc/schema-registry.git"
  "https://github.com/strimzi/strimzi-kafka-operator.git"
  "https://github.com/debezium/debezium.git"
  "https://github.com/datastax/java-driver.git"

  # === Java — extended enterprise ===
  "https://github.com/hazelcast/hazelcast-jet.git"
  "https://github.com/infinispan/infinispan.git"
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

  # === C# enterprise ===
  "https://github.com/dotnet/orleans.git"
  "https://github.com/akkadotnet/akka.net.git"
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

  # === Python — LLM observability ===
  "https://github.com/langfuse/langfuse.git"
  "https://github.com/traceloop/openllmetry.git"
  "https://github.com/pydantic/logfire.git"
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

  # === Python — web, backend, APM ===
  "https://github.com/RasaHQ/rasa.git"
  "https://github.com/celery/kombu.git"
  "https://github.com/mitmproxy/mitmproxy.git"
  "https://github.com/plotly/plotly.py.git"
  "https://github.com/python-telegram-bot/python-telegram-bot.git"
  "https://github.com/Rapptz/discord.py.git"
  "https://github.com/paramiko/paramiko.git"
  "https://github.com/fabric/fabric.git"

  # === TypeScript/JavaScript — backend, microservices ===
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
  "https://github.com/wasp-lang/wasp.git"
  "https://github.com/meteor/meteor.git"
  "https://github.com/typestack/routing-controllers.git"
  "https://github.com/supabase/supabase-js.git"
  "https://github.com/aws-amplify/amplify-js.git"
  "https://github.com/firebase/firebase-js-sdk.git"
  "https://github.com/nextauthjs/next-auth.git"
  "https://github.com/lucia-auth/lucia.git"

  # === TypeScript/JavaScript — auth, utilities, FP-test ===
  "https://github.com/axios/axios.git"
  "https://github.com/node-fetch/node-fetch.git"
  "https://github.com/google/zx.git"
  "https://github.com/tj/commander.js.git"

  # === Rust — observability, distributed systems ===
  "https://github.com/open-telemetry/opentelemetry-rust.git"
  "https://github.com/autometrics-dev/autometrics-rs.git"
  "https://github.com/delta-io/delta-rs.git"
  "https://github.com/tokio-rs/tracing.git"
  "https://github.com/apollographql/router.git"
  "https://github.com/dioxuslabs/dioxus.git"
  "https://github.com/leptos-rs/leptos.git"
  "https://github.com/wasmerio/wasmer.git"
  "https://github.com/bytecodealliance/wasmtime.git"
  "https://github.com/zellij-org/zellij.git"

  # === C++ — OTel SDK ===
  "https://github.com/open-telemetry/opentelemetry-cpp.git"

  # === Scala, Kotlin ===
  "https://github.com/akka/akka-http.git"
  "https://github.com/http4s/http4s.git"
  "https://github.com/typelevel/cats.git"
  "https://github.com/circe/circe.git"
  "https://github.com/google/ksp.git"
  "https://github.com/JetBrains/compose-multiplatform.git"
  "https://github.com/reactivex/rxkotlin.git"

  # === Dart ===
  "https://github.com/isar-community/isar.git"
  "https://github.com/hivedb/hive.git"

  # === Gleam ===
  "https://github.com/gleam-lang/gleam.git"

  # === Python data science — FP-test repos ===
  "https://github.com/matplotlib/matplotlib.git"
  "https://github.com/numpy/numpy.git"
  "https://github.com/scipy/scipy.git"
  "https://github.com/pandas-dev/pandas.git"
  "https://github.com/jupyter/notebook.git"
  "https://github.com/mwaskom/seaborn.git"

  # === Ruby — FP-test repos ===
  "https://github.com/flippercloud/flipper.git"
  "https://github.com/puma/puma.git"
  "https://github.com/forem/forem.git"

  # === TypeScript/JavaScript — build tools, FP-test ===
  "https://github.com/yiisoft/yii2.git"
  "https://github.com/evanw/esbuild.git"
  "https://github.com/parcel-bundler/parcel.git"
  "https://github.com/lerna/lerna.git"
  "https://github.com/nrwl/nx.git"
  "https://github.com/pmndrs/react-spring.git"
  "https://github.com/framer/motion.git"
  "https://github.com/radix-ui/primitives.git"
  "https://github.com/mantinedev/mantine.git"
  "https://github.com/pmndrs/jotai.git"
  "https://github.com/solidjs/solid-start.git"
  "https://github.com/APITable/apitable.git"
  "https://github.com/makeplane/plane.git"

  # === Elixir ===
  "https://github.com/ash-project/ash.git"
  "https://github.com/cabol/nebulex.git"
  "https://github.com/bitwalker/libcluster.git"
  "https://github.com/nerves-hub/nerves_hub_web.git"

  # === Lua ===
  "https://github.com/apache/apisix.git"
  "https://github.com/3scale/apicast.git"
  "https://github.com/openresty/openresty.git"
  "https://github.com/leafo/lapis.git"
  "https://github.com/ledgetech/lua-resty-http.git"

  # === Swift ===
  "https://github.com/vapor/vapor.git"
  "https://github.com/hummingbird-project/hummingbird.git"
  "https://github.com/apple/swift-metrics.git"
  "https://github.com/apple/swift-distributed-actors.git"
  "https://github.com/soto-project/soto.git"
  "https://github.com/grpc/grpc-swift.git"
  "https://github.com/swift-server/async-http-client.git"
  "https://github.com/swift-server/swift-aws-lambda-runtime.git"

  # === Kotlin, Scala (extended) ===
  "https://github.com/arrow-kt/arrow.git"
  "https://github.com/JetBrains/Exposed.git"
  "https://github.com/kotlin-orm/ktorm.git"
  "https://github.com/lagom/lagom.git"
  "https://github.com/akka/akka-grpc.git"
  "https://github.com/scalapb/ScalaPB.git"
  "https://github.com/tpolecat/skunk.git"

  # === Groovy/Jenkins ===
  "https://github.com/grails/grails-core.git"

  # === HCL providers ===
  "https://github.com/hashicorp/terraform-provider-datadog.git"
  "https://github.com/grafana/terraform-provider-grafana.git"
  "https://github.com/newrelic/terraform-provider-newrelic.git"

  # === PHP ===
  "https://github.com/roadrunner-server/roadrunner.git"
  "https://github.com/php-pm/php-pm.git"

  # === Go — extended coverage ===
  "https://github.com/kubernetes-sigs/aws-load-balancer-controller.git"
  "https://github.com/coder/coder.git"
  "https://github.com/envoyproxy/gateway.git"
  "https://github.com/solo-io/gloo.git"
  "https://github.com/weaveworks/weave-gitops.git"
  "https://github.com/authzed/spicedb.git"
  "https://github.com/warpstreamlabs/bento.git"
  "https://github.com/twitchtv/twirp.git"
  "https://github.com/planetscale/vitess-operator.git"
  "https://github.com/nsqio/nsq.git"
  "https://github.com/ClickHouse/clickhouse-go.git"
  "https://github.com/istio/proxy.git"
  "https://github.com/dragonflydb/dragonfly.git"

  # === Python APM, TS/JS microservices ===
  "https://github.com/elastic/apm-agent-python.git"
  "https://github.com/triton-inference-server/server.git"
  "https://github.com/kserve/kserve.git"
  "https://github.com/DataDog/datadogpy.git"
  "https://github.com/getsentry/relay.git"
  "https://github.com/getsentry/snuba.git"
  "https://github.com/sanic-org/sanic.git"
  "https://github.com/zalando/connexion.git"
  "https://github.com/python-attrs/attrs.git"
  "https://github.com/moleculerjs/moleculer.git"
  "https://github.com/taskforcesh/bullmq.git"
  "https://github.com/parse-community/parse-server.git"
  "https://github.com/mercurius-js/mercurius.git"
  "https://github.com/hapijs/hapi.git"

  # === Java APM ===
  "https://github.com/spring-cloud/spring-cloud-gateway.git"
  "https://github.com/DataDog/dd-trace-java.git"
  "https://github.com/newrelic/newrelic-java-agent.git"
  "https://github.com/neo4j/neo4j-java-driver.git"

  # === C# identity ===
  "https://github.com/IdentityServer/IdentityServer4.git"
  "https://github.com/openiddict/openiddict-core.git"
  "https://github.com/DapperLib/Dapper.git"

  # === Rust blockchain ===
  "https://github.com/tikv/pd.git"
  "https://github.com/datafuselabs/databend.git"
  "https://github.com/paritytech/substrate.git"
  "https://github.com/paritytech/polkadot.git"
  "https://github.com/paradigmxyz/reth.git"
  "https://github.com/sigp/lighthouse.git"

  # === Kotlin/Scala extended ===
  "https://github.com/http4k/http4k.git"
  "https://github.com/karafka/karafka.git"
  "https://github.com/karafka/waterdrop.git"
  "https://github.com/akka/alpakka-kafka.git"
  "https://github.com/zio/zio-http.git"
  "https://github.com/softwaremill/tapir.git"
  "https://github.com/kamon-io/kamon.git"
  "https://github.com/typelevel/fs2.git"

  # === Ruby extended ===
  "https://github.com/sinatra/sinatra.git"
  "https://github.com/rack/rack.git"
  "https://github.com/socketry/falcon.git"
  "https://github.com/rubocop/rubocop.git"

  # === PHP extended ===
  "https://github.com/amphp/amp.git"
  "https://github.com/hyperf/hyperf.git"
  "https://github.com/laravel/framework.git"
  "https://github.com/spiral/framework.git"
  "https://github.com/swoole/swoole.git"
  "https://github.com/reactphp/react.git"

  # === C++ — heavy (grpc, proxygen, brpc) ===
  "https://github.com/grpc/grpc.git"
  "https://github.com/facebook/proxygen.git"
  "https://github.com/apache/brpc.git"

  # === C++ — very heavy (databases, system libs) ===
  "https://github.com/scylladb/scylladb.git"
  "https://github.com/yugabyte/yugabyte-db.git"
  "https://github.com/redpanda-data/redpanda.git"
  "https://github.com/duckdb/duckdb.git"
  "https://github.com/abseil/abseil-cpp.git"
  "https://github.com/facebook/folly.git"
  "https://github.com/microsoft/onnxruntime.git"

  # === Elixir extended ===
  "https://github.com/supabase/realtime.git"
  "https://github.com/mtrudel/bandit.git"
  "https://github.com/ex-aws/ex_aws.git"

  # === Lua extended ===
  "https://github.com/openresty/lua-nginx-module.git"

  # === Swift extended ===
  "https://github.com/vapor/fluent.git"
  "https://github.com/vapor/queues.git"
  "https://github.com/apple/swift-distributed-tracing.git"
  "https://github.com/apple/swift-service-lifecycle.git"
  "https://github.com/swift-server/RediStack.git"
  "https://github.com/serverpod/serverpod.git"
  "https://github.com/apple/swift-log.git"

  # === Dart extended ===
  "https://github.com/supabase/supabase-flutter.git"

  # === HCL providers extended ===
  "https://github.com/hashicorp/terraform-provider-google.git"
  "https://github.com/hashicorp/terraform-provider-azurerm.git"
  "https://github.com/hashicorp/terraform-provider-kubernetes.git"
  "https://github.com/hashicorp/terraform-provider-helm.git"
  "https://github.com/hashicorp/terraform-provider-vault.git"
  "https://github.com/DataDog/terraform-provider-datadog.git"
  "https://github.com/mongodb/terraform-provider-mongodbatlas.git"
  "https://github.com/integrations/terraform-provider-github.git"

  # === Groovy/Jenkins extended ===
  "https://github.com/jenkinsci/pipeline-plugin.git"
  "https://github.com/jenkinsci/prometheus-plugin.git"

  # === SQL / analytics ===
  "https://github.com/getredash/redash.git"
  "https://github.com/timescale/promscale.git"
)

# Collision names — basename matches that need org-prefix to avoid directory conflicts.
COLLISION_NAMES="server cli core kit sdk sdk-go analytics flux framework fabric terraform-provider-datadog"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPOS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)/repos3"
mkdir -p "$REPOS_DIR"

total=${#REPOS[@]}
echo "Cloning $total Wave 3 repositories into: $REPOS_DIR"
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
