export type XraySampleLang =
  | 'go'
  | 'py'
  | 'ts'
  | 'java'
  | 'cs'
  | 'rs'
  | 'js'
  | 'rb'
  | 'php'
  | 'cpp'
  | 'scala'
  | 'swift'
  | 'dart'
  | 'ex'
  | 'lua'
  | 'kt'
  | 'groovy'
  | 'hcl'
  | 'sh'
  | 'sql'
  | 'json'
  | 'yaml';

export interface TaintHop {
  role: 'source' | 'param' | 'sink';
  symbol: string;
  file: string;
  line: number;
}

export interface XraySample {
  language: XraySampleLang;
  displayName: string;
  filename: string;
  code: string;
  highlightLine: number; // 1-based
  taintHops: [TaintHop, TaintHop, TaintHop];
  dollarEstimate: number; // monthly USD
  vendor:
    | 'Datadog'
    | 'Prometheus'
    | 'CloudWatch'
    | 'OTel'
    | 'Azure Application Insights'
    | 'OpenTelemetry'
    | 'New Relic'
    | 'Honeycomb'
    | 'AWS X-Ray'
    | 'InfluxDB'
    | 'Wavefront'
    | 'GCP Cloud Monitoring'
    | 'Sentry'
    | 'Telegraf'
    | 'VictoriaMetrics'
    | 'Dynatrace'
    | 'AppDynamics'
    | 'Splunk SignalFx'
    | 'AWS CloudWatch'
    | 'QuestDB'
    | 'CloudWatch EMF'
    | 'Grafana Mimir';
  ruleId: string;
  whyRisky: string;
}

export const XRAY_SAMPLES: Record<XraySampleLang, XraySample> = {
  go: {
    language: 'go',
    displayName: 'Go',
    filename: 'pkg/httpmetrics/handler.go',
    code: [
      'func RecordHTTPRequest(req *http.Request, dur time.Duration) {',
      '    userID := req.Header.Get("X-User-ID")',
      '    tags := []string{',
      '        "method:" + req.Method,',
      '        "user_id:" + userID,',
      '    }',
      '    statsd.Histogram("api.request.duration", dur.Seconds(), tags, 1)',
      '}',
    ].join('\n'),
    highlightLine: 5,
    taintHops: [
      { role: 'source', symbol: 'req.Header.Get("X-User-ID")', file: 'handler.go', line: 2 },
      { role: 'param', symbol: 'userID', file: 'handler.go', line: 5 },
      { role: 'sink', symbol: 'statsd.Histogram(tags)', file: 'handler.go', line: 7 },
    ],
    dollarEstimate: 47200,
    vendor: 'Datadog',
    ruleId: 'MG-GO-SSA-HTTP-001',
    whyRisky:
      'X-User-ID is unbounded per user; each value creates a new Datadog custom metric series billed at $0.05/mo.',
  },
  py: {
    language: 'py',
    displayName: 'Python',
    filename: 'app/metrics.py',
    code: [
      'from prometheus_client import Counter',
      '',
      'requests = Counter("http_requests", "requests", ["user_id", "endpoint"])',
      '',
      'def track(request):',
      '    requests.labels(',
      '        user_id=request.user.id,',
      '        endpoint=request.path,',
      '    ).inc()',
    ].join('\n'),
    highlightLine: 7,
    taintHops: [
      { role: 'source', symbol: 'request.user.id', file: 'metrics.py', line: 7 },
      { role: 'param', symbol: 'user_id', file: 'metrics.py', line: 7 },
      { role: 'sink', symbol: 'Counter.labels()', file: 'metrics.py', line: 6 },
    ],
    dollarEstimate: 38400,
    vendor: 'Prometheus',
    ruleId: 'MG-PY-DFA-004',
    whyRisky:
      'request.user.id is per-user unbounded; Prometheus stores one time-series per label tuple — VM OOMs at ~2M series.',
  },
  ts: {
    language: 'ts',
    displayName: 'TypeScript',
    filename: 'src/middleware/metrics.ts',
    code: [
      'import { Histogram } from "prom-client";',
      '',
      'const latency = new Histogram({',
      '  name: "http_latency",',
      '  labelNames: ["route", "session"],',
      '});',
      '',
      'export function record(req, ms) {',
      '  latency.labels(req.route, req.session.id).observe(ms);',
      '}',
    ].join('\n'),
    highlightLine: 9,
    taintHops: [
      { role: 'source', symbol: 'req.session.id', file: 'metrics.ts', line: 9 },
      { role: 'param', symbol: 'session', file: 'metrics.ts', line: 5 },
      { role: 'sink', symbol: 'Histogram.labels()', file: 'metrics.ts', line: 9 },
    ],
    dollarEstimate: 52800,
    vendor: 'Datadog',
    ruleId: 'MG-TS-SSA-HTTP-014',
    whyRisky:
      'session.id is rotated per login — even bounded users explode the histogram cardinality across sessions.',
  },
  java: {
    language: 'java',
    displayName: 'Java',
    filename: 'CheckoutMetrics.java',
    code: [
      'import io.micrometer.core.instrument.Tags;',
      '',
      'public void recordCheckout(Checkout checkout) {',
      '  registry.counter(',
      '    "checkout.completed",',
      '    Tags.of("email", checkout.getEmail())',
      '  ).increment();',
      '}',
    ].join('\n'),
    highlightLine: 6,
    taintHops: [
      { role: 'source', symbol: 'checkout.getEmail()', file: 'CheckoutMetrics.java', line: 6 },
      { role: 'param', symbol: 'Tags.of("email")', file: 'CheckoutMetrics.java', line: 6 },
      { role: 'sink', symbol: 'registry.counter(tags)', file: 'CheckoutMetrics.java', line: 4 },
    ],
    dollarEstimate: 41600,
    vendor: 'Datadog',
    ruleId: 'MG-JAVA-SSA-HTTP-007',
    whyRisky:
      'Email is unbounded across customer base; Micrometer dispatches one Datadog metric per tag tuple — $0.05/mo each.',
  },
  cs: {
    language: 'cs',
    displayName: 'C#',
    filename: 'src/Telemetry/CheckoutTelemetry.cs',
    code: [
      'public class CheckoutTelemetry',
      '{',
      '    private readonly TelemetryClient _telemetry;',
      '',
      '    public void TrackCheckout(HttpContext ctx, decimal amount)',
      '    {',
      '        var orderId = ctx.Request.Headers["X-Order-Id"].ToString();',
      '        var props = new Dictionary<string, string>',
      '        {',
      '            ["order_id"] = orderId,',
      '            ["tenant"] = ctx.User.FindFirst("tid")?.Value',
      '        };',
      '        _telemetry.TrackEvent("checkout.completed", props);',
      '    }',
      '}',
    ].join('\n'),
    highlightLine: 13,
    taintHops: [
      { role: 'source', symbol: 'ctx.Request.Headers["X-Order-Id"]', file: 'CheckoutTelemetry.cs', line: 7 },
      { role: 'param', symbol: 'props["order_id"]', file: 'CheckoutTelemetry.cs', line: 10 },
      { role: 'sink', symbol: 'TelemetryClient.TrackEvent(props)', file: 'CheckoutTelemetry.cs', line: 13 },
    ],
    dollarEstimate: 44800,
    vendor: 'Azure Application Insights',
    ruleId: 'MG-CS-APPINSIGHTS-DFA-007',
    whyRisky:
      'X-Order-Id is unbounded per checkout; each value becomes a new customEvents dimension, breaking Application Insights pre-aggregation and inflating Log Analytics ingestion billed per GB.',
  },
  rs: {
    language: 'rs',
    displayName: 'Rust',
    filename: 'src/telemetry/http_metrics.rs',
    code: [
      'use opentelemetry::{global, KeyValue};',
      'use axum::{extract::Request, response::Response};',
      '',
      'pub async fn record_request(req: &Request, status: u16) {',
      '    let meter = global::meter("http.server");',
      '    let user_id = req.headers().get("x-user-id").and_then(|v| v.to_str().ok()).unwrap_or("anon");',
      '    let histogram = meter.f64_histogram("http.server.duration").build();',
      '    let attrs = [',
      '        KeyValue::new("http.route", req.uri().path().to_string()),',
      '        KeyValue::new("user.id", user_id.to_string()),',
      '        KeyValue::new("http.status_code", status as i64),',
      '    ];',
      '    histogram.record(0.0, &attrs);',
      '}',
    ].join('\n'),
    highlightLine: 10,
    taintHops: [
      { role: 'source', symbol: 'req.headers().get("x-user-id")', file: 'http_metrics.rs', line: 6 },
      { role: 'param', symbol: 'user_id', file: 'http_metrics.rs', line: 6 },
      { role: 'sink', symbol: 'KeyValue::new("user.id", user_id.to_string())', file: 'http_metrics.rs', line: 10 },
    ],
    dollarEstimate: 46800,
    vendor: 'OpenTelemetry',
    ruleId: 'MG-RS-OTEL-018',
    whyRisky:
      'The x-user-id header is attacker-controllable and unbounded per end-user; each distinct value spawns a new OTel attribute set, which most backends (Prometheus, Datadog, Honeycomb) bill as an independent time series.',
  },
  js: {
    language: 'js',
    displayName: 'JavaScript',
    filename: 'src/routes/checkout.js',
    code: [
      "const newrelic = require('newrelic');",
      '',
      'function trackCheckout(req, res, order) {',
      "  newrelic.addCustomAttribute('orderId', order.id);",
      "  newrelic.addCustomAttribute('customerEmail', req.user.email);",
      "  newrelic.recordMetric('Custom/Checkout/Completed', order.totalCents);",
      '  res.json({ ok: true, orderId: order.id });',
      '}',
      '',
      'module.exports = { trackCheckout };',
    ].join('\n'),
    highlightLine: 5,
    taintHops: [
      { role: 'source', symbol: 'req.user.email', file: 'checkout.js', line: 5 },
      { role: 'param', symbol: 'customerEmail', file: 'checkout.js', line: 5 },
      { role: 'sink', symbol: 'newrelic.addCustomAttribute()', file: 'checkout.js', line: 5 },
    ],
    dollarEstimate: 46800,
    vendor: 'New Relic',
    ruleId: 'MG-JS-NEWRELIC-009',
    whyRisky:
      'req.user.email is unbounded per customer; New Relic indexes every custom attribute as a facetable dimension on the Transaction event, multiplying NRDB ingest cost and breaking facet queries past the 1k unique-value cap.',
  },
  rb: {
    language: 'rb',
    displayName: 'Ruby',
    filename: 'app/observability/honeycomb_tracker.rb',
    code: [
      'def track_request_completed(span, request, user)',
      '  Honeycomb.add_field("http.method", request.method)',
      '  Honeycomb.add_field("http.route", request.route)',
      '  Honeycomb.add_field("user.id", user.id)',
      '  Honeycomb.add_field("session.id", request.session.id)',
      '  Honeycomb.add_field("status_code", request.status)',
      'end',
    ].join('\n'),
    highlightLine: 4,
    taintHops: [
      { role: 'source', symbol: 'user.id', file: 'honeycomb_tracker.rb', line: 4 },
      { role: 'param', symbol: 'user.id', file: 'honeycomb_tracker.rb', line: 4 },
      { role: 'sink', symbol: 'Honeycomb.add_field', file: 'honeycomb_tracker.rb', line: 4 },
    ],
    dollarEstimate: 44800,
    vendor: 'Honeycomb',
    ruleId: 'MG-RB-HONEYCOMB-009',
    whyRisky:
      'user.id is unbounded per authenticated user; beeline-ruby indexes every add_field key as a queryable column, and Honeycomb bills per event ingested plus retention storage that scales with unique high-cardinality dimensions like user.id.',
  },
  php: {
    language: 'php',
    displayName: 'PHP',
    filename: 'app/Http/Middleware/XrayTrace.php',
    code: [
      '<?php',
      'use Aws\\XRay\\XRayClient;',
      'use Pkerrigan\\Xray\\Segment;',
      '',
      'public function handle(Request $request, Closure $next)',
      '{',
      '    $segment = Segment::getCurrent();',
      "    $segment->addAnnotation('user_id', $request->user()->getAuthIdentifier());",
      "    $segment->addAnnotation('request_path', $request->path());",
      '    return $next($request);',
      '}',
    ].join('\n'),
    highlightLine: 8,
    taintHops: [
      { role: 'source', symbol: '$request->user()->getAuthIdentifier()', file: 'XrayTrace.php', line: 8 },
      { role: 'param', symbol: 'user_id', file: 'XrayTrace.php', line: 8 },
      { role: 'sink', symbol: 'Segment::addAnnotation()', file: 'XrayTrace.php', line: 8 },
    ],
    dollarEstimate: 43200,
    vendor: 'AWS X-Ray',
    ruleId: 'MG-PHP-XRAY-007',
    whyRisky:
      'The authenticated user ID is unbounded per end-user and lands in an X-Ray indexed annotation; X-Ray bills $5 per million indexed traces and indexed annotations explode the searchable trace fan-out for every filter expression query.',
  },
  cpp: {
    language: 'cpp',
    displayName: 'C++',
    filename: 'src/telemetry/InfluxWriter.cpp',
    code: [
      'std::string user_id = req.header("X-User-ID");',
      'std::string line = "http_requests,endpoint=" + req.path()',
      '                 + ",user_id=" + user_id',
      '                 + " duration=" + std::to_string(dur_ms) + "i";',
      'httplib::Client influx("http://influxdb:8086");',
      'influx.set_basic_auth(user, token);',
      'auto res = influx.Post("/write?db=telemetry&precision=ms",',
      '                       line, "text/plain");',
    ].join('\n'),
    highlightLine: 8,
    taintHops: [
      { role: 'source', symbol: 'req.header("X-User-ID")', file: 'InfluxWriter.cpp', line: 1 },
      { role: 'param', symbol: 'user_id tag value in line protocol', file: 'InfluxWriter.cpp', line: 3 },
      { role: 'sink', symbol: 'influx.Post("/write", line)', file: 'InfluxWriter.cpp', line: 8 },
    ],
    dollarEstimate: 44800,
    vendor: 'InfluxDB',
    ruleId: 'MG-CPP-INFLUX-007',
    whyRisky:
      'X-User-ID is unbounded per caller; InfluxDB line protocol treats each unique tag value as a new series, exploding the TSI index and driving storage + query cost on the user_id tag column.',
  },
  scala: {
    language: 'scala',
    displayName: 'Scala',
    filename: 'app/services/CheckoutService.scala',
    code: [
      'import kamon.Kamon',
      'import kamon.tag.TagSet',
      '',
      'class CheckoutService {',
      '  def recordPurchase(req: PurchaseRequest, amount: Double): Unit = {',
      '    val customerId = req.session.customerId',
      '    val tags = TagSet.of("region", req.region).withTag("customer_id", customerId)',
      '    Kamon.counter("checkout.purchases").withTags(tags).increment()',
      '    Kamon.histogram("checkout.amount").withTags(tags).record(amount.toLong)',
      '  }',
      '}',
    ].join('\n'),
    highlightLine: 8,
    taintHops: [
      { role: 'source', symbol: 'req.session.customerId', file: 'CheckoutService.scala', line: 6 },
      { role: 'param', symbol: 'customer_id', file: 'CheckoutService.scala', line: 7 },
      { role: 'sink', symbol: 'Kamon.counter().withTags()', file: 'CheckoutService.scala', line: 8 },
    ],
    dollarEstimate: 44800,
    vendor: 'Wavefront',
    ruleId: 'MG-SC-WAVEFRONT-021',
    whyRisky:
      "customerId from the session is unbounded per shopper; Kamon's Wavefront reporter forwards each TagSet as a distinct point-tag combination, multiplying billable PPS across both the counter and histogram series.",
  },
  swift: {
    language: 'swift',
    displayName: 'Swift',
    filename: 'Sources/Checkout/CheckoutMetrics.swift',
    code: [
      'func recordCheckoutLatency(order: Order, latencyMs: Double) async throws {',
      '    let url = URL(string: "https://monitoring.googleapis.com/v3/projects/metricguard-prod/timeSeries")!',
      '    var request = URLRequest(url: url)',
      '    request.httpMethod = "POST"',
      '    request.setValue("Bearer \\(try await TokenProvider.accessToken())", forHTTPHeaderField: "Authorization")',
      '    let body: [String: Any] = ["timeSeries": [[',
      '        "metric": ["type": "custom.googleapis.com/checkout/latency",',
      '                   "labels": ["region": order.region, "customer_id": order.customerID]],',
      '        "points": [["value": ["doubleValue": latencyMs]]]]]]',
      '    request.httpBody = try JSONSerialization.data(withJSONObject: body)',
      '    _ = try await URLSession.shared.data(for: request)',
      '}',
    ].join('\n'),
    highlightLine: 8,
    taintHops: [
      { role: 'source', symbol: 'order.customerID', file: 'CheckoutMetrics.swift', line: 8 },
      { role: 'param', symbol: 'labels.customer_id', file: 'CheckoutMetrics.swift', line: 8 },
      { role: 'sink', symbol: 'POST monitoring.googleapis.com/v3/.../timeSeries', file: 'CheckoutMetrics.swift', line: 12 },
    ],
    dollarEstimate: 44800,
    vendor: 'GCP Cloud Monitoring',
    ruleId: 'MG-SW-GCP-009',
    whyRisky:
      'order.customerID is unbounded per shopper; GCP Cloud Monitoring bills each unique label combination as a separate time series at $0.30/MiB ingested, and custom metrics are capped at 10k active streams per project before writes are rejected.',
  },
  dart: {
    language: 'dart',
    displayName: 'Dart',
    filename: 'lib/checkout/error_reporter.dart',
    code: [
      'Future<void> reportCheckoutFailure(Order order, Object error) async {',
      '  await Sentry.configureScope((scope) {',
      "    scope.setTag('order_id', order.id);",
      "    scope.setTag('customer_email', order.customer.email);",
      '    scope.setUser(SentryUser(id: order.customer.id));',
      '  });',
      '  await Sentry.captureException(error);',
      '}',
    ].join('\n'),
    highlightLine: 3,
    taintHops: [
      { role: 'source', symbol: 'order.id', file: 'error_reporter.dart', line: 3 },
      { role: 'param', symbol: 'order_id', file: 'error_reporter.dart', line: 3 },
      { role: 'sink', symbol: 'scope.setTag()', file: 'error_reporter.dart', line: 3 },
    ],
    dollarEstimate: 36800,
    vendor: 'Sentry',
    ruleId: 'MG-DT-SENTRY-009',
    whyRisky:
      'order.id is unbounded per checkout; Sentry indexes every setTag value as a searchable dimension, so each unique order ID inflates the tag-key cardinality and triggers per-event quota overage on the Flutter SDK.',
  },
  ex: {
    language: 'ex',
    displayName: 'Elixir',
    filename: 'lib/checkout_web/telemetry.ex',
    code: [
      'defmodule CheckoutWeb.Telemetry do',
      '  use Supervisor',
      '  import Telemetry.Metrics',
      '',
      '  def start_link(arg), do: Supervisor.start_link(__MODULE__, arg, name: __MODULE__)',
      '',
      '  def init(_arg) do',
      '    children = [',
      '      {TelemetryMetricsStatsd,',
      '       formatter: :standard,',
      '       host: "telegraf.observability.svc",',
      '       port: 8125,',
      '       metrics: [',
      '         counter("checkout.order.placed.count",',
      '           tags: [:tenant_id, :order_id]',
      '         )',
      '       ]}',
      '    ]',
      '',
      '    Supervisor.init(children, strategy: :one_for_one)',
      '  end',
      'end',
    ].join('\n'),
    highlightLine: 13,
    taintHops: [
      { role: 'source', symbol: ':order_id', file: 'lib/checkout_web/telemetry.ex', line: 14 },
      { role: 'param', symbol: 'tags: [:tenant_id, :order_id]', file: 'lib/checkout_web/telemetry.ex', line: 14 },
      { role: 'sink', symbol: 'TelemetryMetricsStatsd -> Telegraf statsd input', file: 'lib/checkout_web/telemetry.ex', line: 10 },
    ],
    dollarEstimate: 44800,
    vendor: 'Telegraf',
    ruleId: 'MG-EX-TELEGRAF-008',
    whyRisky:
      'order_id is unbounded per checkout; TelemetryMetricsStatsd ships one DogStatsD line per (tenant_id, order_id) to Telegraf 8125, and the statsd input materialises each tag set as a distinct InfluxDB series billed per cardinality.',
  },
  lua: {
    language: 'lua',
    displayName: 'Lua',
    filename: 'lualib/metrics/http_tracker.lua',
    code: [
      'local prometheus = require("prometheus")',
      'local _M = {}',
      'local http_requests = prometheus:counter("http_requests_total", "HTTP requests", {"method", "endpoint", "user_id"})',
      '',
      'function _M.track()',
      '  local user_id = ngx.var.http_x_user_id or ngx.var.cookie_session',
      '  http_requests:inc(1, {ngx.req.get_method(), ngx.var.uri, user_id})',
      'end',
      'return _M',
    ].join('\n'),
    highlightLine: 7,
    taintHops: [
      { role: 'source', symbol: 'ngx.var.http_x_user_id', file: 'http_tracker.lua', line: 6 },
      { role: 'param', symbol: 'user_id', file: 'http_tracker.lua', line: 7 },
      { role: 'sink', symbol: 'prometheus:counter:inc()', file: 'http_tracker.lua', line: 7 },
    ],
    dollarEstimate: 44800,
    vendor: 'VictoriaMetrics',
    ruleId: 'MG-LUA-VM-009',
    whyRisky:
      'X-User-ID is unbounded per visitor; nginx-lua-prometheus exports each label tuple to vmagent, creating one new VictoriaMetrics active time series per user_id with ongoing ingest and storage cost.',
  },
  kt: {
    language: 'kt',
    displayName: 'Kotlin',
    filename: 'src/main/kotlin/com/acme/billing/InvoiceMetrics.kt',
    code: [
      'import io.dynatrace.metric.util.Metric',
      'import io.dynatrace.metric.util.DimensionList',
      '',
      'fun recordInvoice(invoice: Invoice, amountCents: Long) {',
      '    val tenantId = invoice.customer.id.toString()',
      '    val dims = DimensionList.fromCollection(listOf(',
      '        Dimension.create("tenant_id", tenantId),',
      '        Dimension.create("region", invoice.region),',
      '    ))',
      '    val metric = Metric.builder("billing.invoice.amount")',
      '        .setLongCounterValue(amountCents)',
      '        .setDimensions(dims)',
      '        .build()',
      '    dynatraceExporter.export(metric.serialize())',
      '}',
    ].join('\n'),
    highlightLine: 12,
    taintHops: [
      { role: 'source', symbol: 'invoice.customer.id', file: 'InvoiceMetrics.kt', line: 5 },
      { role: 'param', symbol: 'tenant_id', file: 'InvoiceMetrics.kt', line: 7 },
      { role: 'sink', symbol: 'Metric.builder().setDimensions()', file: 'InvoiceMetrics.kt', line: 12 },
    ],
    dollarEstimate: 44800,
    vendor: 'Dynatrace',
    ruleId: 'MG-KT-DYNATRACE-011',
    whyRisky:
      'invoice.customer.id is unbounded per tenant; each unique value attached via Dynatrace DimensionList spawns a new metric series billed under DDU custom-metric ingest quotas.',
  },
  groovy: {
    language: 'groovy',
    displayName: 'Groovy',
    filename: 'src/main/groovy/com/acme/checkout/CheckoutMetricsReporter.groovy',
    code: [
      'import com.singularity.ee.agent.systemagent.api.MetricWriter',
      '',
      'def reportCheckoutLatency(request, long latencyMs) {',
      "    def customerId = request.headers['X-Customer-Id']",
      '    def metricPath = "Custom Metrics|Checkout|Customer|${customerId}|LatencyMs"',
      '    def writer = getMetricWriter(metricPath, MetricWriter.METRIC_AGGREGATION_TYPE_AVERAGE,',
      '            MetricWriter.METRIC_TIME_ROLLUP_TYPE_AVERAGE,',
      '            MetricWriter.METRIC_CLUSTER_ROLLUP_TYPE_INDIVIDUAL)',
      '    writer.printMetric(String.valueOf(latencyMs))',
      '}',
    ].join('\n'),
    highlightLine: 6,
    taintHops: [
      { role: 'source', symbol: "request.headers['X-Customer-Id']", file: 'CheckoutMetricsReporter.groovy', line: 4 },
      { role: 'param', symbol: 'metricPath', file: 'CheckoutMetricsReporter.groovy', line: 5 },
      { role: 'sink', symbol: 'getMetricWriter(metricPath, ...)', file: 'CheckoutMetricsReporter.groovy', line: 6 },
    ],
    dollarEstimate: 61500,
    vendor: 'AppDynamics',
    ruleId: 'MG-GR-APPDYNAMICS-007',
    whyRisky:
      'X-Customer-Id is unbounded per shopper and is interpolated into the AppDynamics custom-metric path passed to getMetricWriter; each distinct customer registers a new metric node, blowing the per-agent custom-metric quota.',
  },
  hcl: {
    language: 'hcl',
    displayName: 'HCL',
    filename: 'terraform/modules/observability/detectors.tf',
    code: [
      'resource "signalfx_detector" "api_latency_per_customer" {',
      '  name        = "API latency p99 - ${var.customer_id}"',
      '  description = "Per-customer latency SLO breach detector"',
      '',
      '  program_text = <<-EOF',
      "    A = data('api.request.duration', filter=filter('customer_id', '${var.customer_id}'))",
      "        .publish(label='per_customer_latency')",
      '  EOF',
      '',
      '  authorized_writer_teams = [signalfx_team.platform.id]',
      '}',
    ].join('\n'),
    highlightLine: 6,
    taintHops: [
      { role: 'source', symbol: 'var.customer_id', file: 'detectors.tf', line: 2 },
      { role: 'param', symbol: 'customer_id filter', file: 'detectors.tf', line: 6 },
      { role: 'sink', symbol: "signalfx_detector.program_text filter('customer_id', ...)", file: 'detectors.tf', line: 6 },
    ],
    dollarEstimate: 54600,
    vendor: 'Splunk SignalFx',
    ruleId: 'MG-TF-SIGNALFX-021',
    whyRisky:
      "var.customer_id is an unbounded tenant identifier interpolated into the SignalFx detector's filter() dimension; each customer spawns a separate MTS (Metric Time Series) billed per-active-MTS, exploding cost as the tenant base grows.",
  },
  sh: {
    language: 'sh',
    displayName: 'Shell',
    filename: 'scripts/ops/emit_checkout_metric.sh',
    code: [
      '#!/usr/bin/env bash',
      '# Emit per-order checkout latency to CloudWatch',
      'ORDER_ID="$(jq -r \'.order_id\' < "$EVENT_PAYLOAD")"',
      'LATENCY_MS="$(jq -r \'.latency_ms\' < "$EVENT_PAYLOAD")"',
      'aws cloudwatch put-metric-data \\',
      '  --namespace "Checkout/Prod" \\',
      '  --metric-name "OrderLatency" \\',
      '  --unit Milliseconds \\',
      '  --value "$LATENCY_MS" \\',
      '  --dimensions "Service=checkout,OrderId=${ORDER_ID}"',
    ].join('\n'),
    highlightLine: 10,
    taintHops: [
      { role: 'source', symbol: "jq -r '.order_id'", file: 'emit_checkout_metric.sh', line: 3 },
      { role: 'param', symbol: 'ORDER_ID', file: 'emit_checkout_metric.sh', line: 3 },
      { role: 'sink', symbol: 'aws cloudwatch put-metric-data --dimensions OrderId=', file: 'emit_checkout_metric.sh', line: 10 },
    ],
    dollarEstimate: 61200,
    vendor: 'AWS CloudWatch',
    ruleId: 'MG-SH-CW-007',
    whyRisky:
      'ORDER_ID is unbounded per checkout; CloudWatch treats each unique dimension Value as a distinct custom metric billed at $0.30/metric/mo, so every order spawns a new series.',
  },
  sql: {
    language: 'sql',
    displayName: 'SQL',
    filename: 'sql/migrations/003_request_metrics.sql',
    code: [
      'CREATE TABLE IF NOT EXISTS request_metrics (',
      '  ts TIMESTAMP,',
      '  endpoint SYMBOL CAPACITY 256 CACHE,',
      '  order_id SYMBOL CAPACITY 256 CACHE,',
      '  latency_ms DOUBLE',
      ') TIMESTAMP(ts) PARTITION BY DAY WAL;',
      '',
      'INSERT INTO request_metrics(ts, endpoint, order_id, latency_ms)',
      'VALUES (now(), :endpoint, :order_id, :latency_ms);',
    ].join('\n'),
    highlightLine: 9,
    taintHops: [
      { role: 'source', symbol: ':order_id', file: '003_request_metrics.sql', line: 9 },
      { role: 'param', symbol: 'order_id SYMBOL', file: '003_request_metrics.sql', line: 4 },
      { role: 'sink', symbol: 'INSERT INTO request_metrics', file: '003_request_metrics.sql', line: 8 },
    ],
    dollarEstimate: 44800,
    vendor: 'QuestDB',
    ruleId: 'MG-SQL-QUESTDB-007',
    whyRisky:
      'order_id is an unbounded per-order identifier bound to a QuestDB SYMBOL column; each new value extends the symbol table and creates a fresh on-disk index partition, exploding storage cost and degrading WAL ingest.',
  },
  json: {
    language: 'json',
    displayName: 'JSON',
    filename: 'src/telemetry/emf/order_latency.json',
    code: [
      '{',
      '  "_aws": {',
      '    "Timestamp": 1717502400000,',
      '    "CloudWatchMetrics": [{',
      '      "Namespace": "Checkout/API",',
      '      "Dimensions": [["Service", "OrderId"]],',
      '      "Metrics": [{"Name": "OrderLatency", "Unit": "Milliseconds"}]',
      '    }]',
      '  },',
      '  "Service": "checkout-api",',
      '  "OrderId": "ord_8f3a91c2e7b04d6f",',
      '  "OrderLatency": 142.7',
      '}',
    ].join('\n'),
    highlightLine: 6,
    taintHops: [
      { role: 'source', symbol: 'OrderId value (ord_8f3a91c2e7b04d6f)', file: 'order_latency.json', line: 11 },
      { role: 'param', symbol: '"OrderId" dimension key', file: 'order_latency.json', line: 6 },
      { role: 'sink', symbol: '_aws.CloudWatchMetrics[].Dimensions', file: 'order_latency.json', line: 6 },
    ],
    dollarEstimate: 58500,
    vendor: 'CloudWatch EMF',
    ruleId: 'MG-JSON-EMF-009',
    whyRisky:
      'OrderId is unbounded per checkout; EMF promotes each unique dimension tuple into a distinct CloudWatch custom metric billed at $0.30/metric/month, so every order creates a new permanent series.',
  },
  yaml: {
    language: 'yaml',
    displayName: 'YAML',
    filename: 'deploy/mimir/agent_config.yaml',
    code: [
      'remote_write:',
      '  - url: https://mimir-distributor.observability.svc/api/v1/push',
      '    headers:',
      '      X-Scope-OrgID: ${TENANT_USER_ID}',
      '    external_labels:',
      '      tenant_id: ${TENANT_USER_ID}',
      '      cluster: prod-us-east-1',
      '      __replica__: replica-${HOSTNAME}',
      'limits:',
      '  max_global_series_per_user: 1500000',
    ].join('\n'),
    highlightLine: 6,
    taintHops: [
      { role: 'source', symbol: '${TENANT_USER_ID}', file: 'agent_config.yaml', line: 4 },
      { role: 'param', symbol: 'tenant_id', file: 'agent_config.yaml', line: 6 },
      { role: 'sink', symbol: 'external_labels', file: 'agent_config.yaml', line: 5 },
    ],
    dollarEstimate: 61500,
    vendor: 'Grafana Mimir',
    ruleId: 'MG-YAML-MIMIR-007',
    whyRisky:
      "${TENANT_USER_ID} is unbounded per user; injecting it into Mimir's external_labels tenant_id slot spawns a new tenant index per value, multiplying active series across the ingester ring and blowing the per-tenant series limit.",
  },
};

export function getXraySample(lang: XraySampleLang): XraySample {
  return XRAY_SAMPLES[lang];
}
