export const ALL_LANGUAGES = [
  'go',
  'python',
  'typescript',
  'java',
  'csharp',
  'rust',
  'php',
  'cpp',
  'ruby',
  'scala',
  'swift',
  'elixir',
  'lua',
  'javascript',
  'groovy',
  'kotlin',
  'dart',
  'hcl',
  'shell',
  'sql',
  'json',
  'yaml',
] as const;
export type Language = (typeof ALL_LANGUAGES)[number];

export interface TrapSnippet {
  language: Language;
  ruleId: string;
  code: string;
  oneLineExplanation: string;
}

export const TRAP_SNIPPETS: readonly TrapSnippet[] = [
  // go
  {
    language: 'go',
    ruleId: 'MG-GO-SSA-HTTP-001',
    code: 'prometheus.NewCounterVec(opts, []string{"user_id"})',
    oneLineExplanation: 'Unbounded user_id label flows into Prometheus counter',
  },
  {
    language: 'go',
    ruleId: 'MG-GO-067',
    code: 'metrics.WithLabelValues(req.URL.Path).Inc()',
    oneLineExplanation: 'Raw URL path used as a Prometheus label',
  },
  // python
  {
    language: 'python',
    ruleId: 'MG-PY-DFA-004',
    code: 'counter.labels(request_id=req.id).inc()',
    oneLineExplanation: 'Per-request UUID becomes a Prometheus label',
  },
  {
    language: 'python',
    ruleId: 'MG-PY-002',
    code: 'statsd.increment("api.calls", tags=[f"user:{user.id}"])',
    oneLineExplanation: 'Unbounded user id in a StatsD tag',
  },
  // typescript
  {
    language: 'typescript',
    ruleId: 'MG-TS-SSA-HTTP-003',
    code: 'datadog.increment("api.calls", 1, [`user:${userId}`]);',
    oneLineExplanation: 'Unbounded user tag in a Datadog increment',
  },
  {
    language: 'typescript',
    ruleId: 'MG-TS-NESTJS-001',
    code: 'this.metrics.requestCounter.inc({ path: req.path });',
    oneLineExplanation: 'NestJS request path used as a Prometheus label',
  },
  // java
  {
    language: 'java',
    ruleId: 'MG-JAVA-SSA-HTTP-002',
    code: 'Metrics.counter("http.requests", "path", request.getURI()).increment();',
    oneLineExplanation: 'Raw URI used as a Micrometer tag',
  },
  {
    language: 'java',
    ruleId: 'MG-JAVA-KAFKA-001',
    code: 'meterRegistry.counter("kafka.records", "client_id", clientId).increment();',
    oneLineExplanation: 'Unbounded Kafka client_id as a Micrometer tag',
  },
  // csharp
  {
    language: 'csharp',
    ruleId: 'MG-CS-APPINSIGHTS-DFA',
    code: 'telemetry.TrackEvent("req", new Dictionary<string,string>{{"sessionId", sessionId}});',
    oneLineExplanation: 'Session id leaks into AppInsights event properties',
  },
  {
    language: 'csharp',
    ruleId: 'MG-CS-SSA-HTTP-001',
    code: '_counter.WithLabels(httpContext.User.Identity.Name).Inc();',
    oneLineExplanation: 'Raw user identity used as a Prometheus.NET label',
  },
  // rust
  {
    language: 'rust',
    ruleId: 'MG-RS-001',
    code: 'counter.with_label_values(&[&request.uri().to_string()]).inc();',
    oneLineExplanation: 'Raw URI used as a Prometheus label in Rust',
  },
  {
    language: 'rust',
    ruleId: 'MG-RS-METRICS-002',
    code: 'metrics::counter!("api.calls", "user_id" => user.id.to_string()).increment(1);',
    oneLineExplanation: 'Unbounded user_id label in the metrics crate',
  },
  // php
  {
    language: 'php',
    ruleId: 'MG-PHP-001',
    code: '$counter->inc(["request_id" => $request->id]);',
    oneLineExplanation: 'Per-request id used as a Prometheus label',
  },
  {
    language: 'php',
    ruleId: 'MG-PHP-002',
    code: 'StatsD::increment("api.calls", 1, ["user:".$user->id]);',
    oneLineExplanation: 'Unbounded user id in a StatsD tag',
  },
  // cpp
  {
    language: 'cpp',
    ruleId: 'MG-CPP-001',
    code: 'counter.Add({{"request_id", req.id}}).Increment();',
    oneLineExplanation: 'Per-request id used as a Prometheus label in C++',
  },
  {
    language: 'cpp',
    ruleId: 'MG-CPP-002',
    code: 'metrics::CreateCounter("api.calls", {{"path", request.path()}});',
    oneLineExplanation: 'Raw HTTP path as a metric label in C++',
  },
  // ruby
  {
    language: 'ruby',
    ruleId: 'MG-RB-001',
    code: 'counter.increment(labels: { user_id: current_user.id })',
    oneLineExplanation: 'Unbounded user_id label in Prometheus.rb',
  },
  {
    language: 'ruby',
    ruleId: 'MG-RB-002',
    code: 'statsd.increment("api.calls", tags: ["user:#{user.id}"])',
    oneLineExplanation: 'Unbounded user id in a StatsD tag',
  },
  // scala
  {
    language: 'scala',
    ruleId: 'MG-SC-001',
    code: 'Kamon.counter("api.calls").withTag("path", request.uri.path).increment()',
    oneLineExplanation: 'Raw URI path used as a Kamon tag',
  },
  {
    language: 'scala',
    ruleId: 'MG-SC-002',
    code: 'metrics.counter("requests", "user_id" -> user.id).inc()',
    oneLineExplanation: 'Unbounded user_id in a Scala metrics counter',
  },
  // swift
  {
    language: 'swift',
    ruleId: 'MG-SW-001',
    code: 'Counter(label: "api.calls", dimensions: [("user", user.id)]).increment()',
    oneLineExplanation: 'Swift Metrics dimension contains unbounded user id',
  },
  {
    language: 'swift',
    ruleId: 'MG-SW-002',
    code: 'Datadog.metrics.increment("api.calls", tags: ["user:\\(user.id)"])',
    oneLineExplanation: 'Unbounded user id in a Datadog Swift SDK tag',
  },
  // elixir
  {
    language: 'elixir',
    ruleId: 'MG-EX-001',
    code: ':telemetry.execute([:api, :call], %{count: 1}, %{user_id: user.id})',
    oneLineExplanation: 'Per-user telemetry metadata becomes high-cardinality',
  },
  {
    language: 'elixir',
    ruleId: 'MG-EX-002',
    code: 'Telemetry.Metrics.counter("api.calls", tags: [:request_id])',
    oneLineExplanation: 'Per-request id used as a Telemetry tag',
  },
  // lua
  {
    language: 'lua',
    ruleId: 'MG-LUA-001',
    code: 'prometheus:counter("api.calls", "Requests", {"user_id"}):inc(1, {ngx.var.user_id})',
    oneLineExplanation: 'OpenResty nginx user_id used as a Prometheus label',
  },
  {
    language: 'lua',
    ruleId: 'MG-LUA-002',
    code: 'statsd.increment("api.calls", 1, {"user:" .. user_id})',
    oneLineExplanation: 'Unbounded user id in a Lua StatsD tag',
  },
  // javascript
  {
    language: 'javascript',
    ruleId: 'MG-JS-001',
    code: 'prometheusCounter.labels(req.user.id).inc();',
    oneLineExplanation: 'Unbounded user id used as a Prometheus label',
  },
  {
    language: 'javascript',
    ruleId: 'MG-JS-002',
    code: 'StatsD.increment("api.calls", 1, [`session:${req.session.id}`]);',
    oneLineExplanation: 'Per-session id in a StatsD tag',
  },
  // groovy
  {
    language: 'groovy',
    ruleId: 'MG-GR-001',
    code: 'meterRegistry.counter("http.requests", "user_id", user.id).increment()',
    oneLineExplanation: 'Unbounded user_id in a Micrometer tag (Groovy)',
  },
  {
    language: 'groovy',
    ruleId: 'MG-GR-002',
    code: 'statsdClient.increment("api.calls", "user:${user.id}")',
    oneLineExplanation: 'Unbounded user id in a Groovy StatsD tag',
  },
  // kotlin
  {
    language: 'kotlin',
    ruleId: 'MG-KT-001',
    code: 'meterRegistry.counter("http.requests", "user_id", user.id).increment()',
    oneLineExplanation: 'Unbounded user_id in a Micrometer tag (Kotlin)',
  },
  {
    language: 'kotlin',
    ruleId: 'MG-KT-002',
    code: 'Metrics.counter("requests").labels(request.path).inc()',
    oneLineExplanation: 'Raw path used as a Micrometer label',
  },
  // dart
  {
    language: 'dart',
    ruleId: 'MG-DT-001',
    code: 'metrics.counter("api.calls", labels: {"user_id": user.id}).inc();',
    oneLineExplanation: 'Unbounded user_id in a Dart metrics label',
  },
  // hcl
  {
    language: 'hcl',
    ruleId: 'MG-TF-001',
    code: 'resource "datadog_metric_metadata" { metric = "api.${var.user_id}.calls" }',
    oneLineExplanation: 'Terraform interpolates per-user value into a metric name',
  },
  {
    language: 'hcl',
    ruleId: 'MG-TF-002',
    code: 'resource "newrelic_alert" { entity = "api-${var.session_id}" }',
    oneLineExplanation: 'Session id interpolated into a New Relic entity name',
  },
  // shell
  {
    language: 'shell',
    ruleId: 'MG-SH-001',
    code: 'curl -X POST $DD_API/api/v1/series -d "{\\"metric\\":\\"api.${USER_ID}.calls\\"}"',
    oneLineExplanation: 'Shell interpolates per-user value into a metric name',
  },
  {
    language: 'shell',
    ruleId: 'MG-SH-002',
    code: 'echo "api.calls,user=${USER_ID} 1i" | nc -q 0 graphite 2003',
    oneLineExplanation: 'Carbon line-protocol with per-user tag',
  },
  // sql
  {
    language: 'sql',
    ruleId: 'MG-SQL-001',
    code: "CREATE METRIC api_calls_${user_id} (count INT);",
    oneLineExplanation: 'Dynamic SQL DDL creates a per-user metric table',
  },
  {
    language: 'sql',
    ruleId: 'MG-SQL-002',
    code: "INSERT INTO metrics (name) VALUES (CONCAT('api.', :user_id, '.calls'));",
    oneLineExplanation: 'Per-user concatenation into a metric name column',
  },
  // json
  {
    language: 'json',
    ruleId: 'MG-JSON-EMF-001',
    code: '{"_aws":{"CloudWatchMetrics":[{"Dimensions":[["UserId"]]}]},"UserId":"u-42"}',
    oneLineExplanation: 'CloudWatch EMF dimension is an unbounded user id',
  },
  {
    language: 'json',
    ruleId: 'MG-JSON-CWA-001',
    code: '{"metricname":"api.calls","dimensions":{"SessionId":"sess-${session}"}}',
    oneLineExplanation: 'CloudWatch agent dimension carries per-session id',
  },
  // yaml
  {
    language: 'yaml',
    ruleId: 'MG-YAML-001',
    code: '- record: api:requests_by_user\n  expr: sum by (user_id) (rate(http_requests_total[5m]))',
    oneLineExplanation: 'Prometheus recording rule groups by unbounded user_id',
  },
  {
    language: 'yaml',
    ruleId: 'MG-YAML-002',
    code: 'processors:\n  attributes:\n    actions:\n      - key: session_id\n        action: insert',
    oneLineExplanation: 'OTel attributes processor adds per-session label to spans',
  },
];
