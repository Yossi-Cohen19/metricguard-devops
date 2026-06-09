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
  /**
   * Optional one-line breakdown of how `dollarEstimate` is computed —
   * rendered under the "$X/mo at <vendor> list price" line in the
   * annotation card. Use when the back-of-envelope math is itself a
   * teaching moment (MAU × unique tag values × per-series price).
   * Omit when the estimate is opaque or vendor-pricing-public-list.
   */
  costBasis?: string;
  remediation: {
    /** One-line code excerpt from `code` being replaced — must match a line of `code` verbatim. */
    codeBefore: string;
    /** Bounded replacement line — same indent, idiomatic to the language. */
    codeAfter: string;
    /** 60–160 char one-liner explaining why the swap collapses cardinality. */
    explanation: string;
  };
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
      'X-User-ID is an attacker-controllable, per-user header with effectively unbounded cardinality; Datadog bills every unique (method, user_id) tag tuple as a distinct custom metric series at $0.05/series/mo, so 1M MAU on a single histogram projects to ~$47k/mo before any rollups apply.',
    costBasis:
      'Modeled at ~1M monthly users / ~944k unique user_id values at Datadog list price.',
    remediation: {
      codeBefore: '        "user_id:" + userID,',
      codeAfter: '        "user_tier:" + classifyTier(userID), // free|pro|enterprise',
      explanation: 'Map the unbounded user id to a 3-value plan-tier enum before tagging; cardinality collapses from N users to 3 series per endpoint.',
    },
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
      'request.user.id is per-user unbounded and lands directly in a prom-client label slot; Prometheus stores one in-memory time series per label tuple, and a 16 GB head OOMs around ~2M active series — well below a mid-sized B2C app\'s user base on a single counter.',
    costBasis:
      'Modeled at ~800k MAU / ~800k unique user_id active series at Grafana Cloud Pro $0.048/active-series/mo.',
    remediation: {
      codeBefore: '        user_id=request.user.id,',
      codeAfter: '        user_cohort=classify_cohort(request.user), # new|active|churned|trial|vip',
      explanation: 'Replace the raw user id with a 5-bucket lifecycle cohort; series count per endpoint becomes constant instead of growing with MAU.',
    },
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
      'req.session.id is rotated on every login and per-device, so even a bounded user base multiplies the histogram label tuple across sessions; Datadog bills each distinct (route, session) pair as a custom metric series at $0.05/series/mo, which compounds with bucket count on histograms.',
    costBasis:
      'Modeled at ~1M MAU rotating ~1.06M unique session ids across routes at Datadog $0.05/series/mo.',
    remediation: {
      codeBefore: '  latency.labels(req.route, req.session.id).observe(ms);',
      codeAfter: '  latency.labels(req.route, req.session.type).observe(ms); // anon|authed|service',
      explanation: 'Swap the per-login session id for a 3-value session-type enum; histogram fan-out becomes 3 x routes instead of unbounded.',
    },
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
      'checkout.getEmail() is unbounded across the customer base and is bridged to Datadog via Micrometer; each unique (email) tag value spawns a distinct custom metric series billed at $0.05/series/mo, so the counter scales linearly with total signups and survives forever in the registry.',
    costBasis:
      'Modeled at ~800k customers / ~832k unique email tag tuples at Datadog $0.05/series/mo.',
    remediation: {
      codeBefore: '    Tags.of("email", checkout.getEmail())',
      codeAfter: '    Tags.of("customer_segment", checkout.getCustomer().getSegment()) // smb|mid|ent',
      explanation: 'Replace the raw email with a 3-value customer segment derived upstream; series count is bounded by segment, not customer count.',
    },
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
      'X-Order-Id is an unbounded per-checkout header propagated into a customEvents dimension; Application Insights stops pre-aggregating once a dimension\'s cardinality exceeds the sampling threshold, forcing raw events into Log Analytics where ingest is billed per GB and queries scale linearly with retained event volume.',
    costBasis:
      'Modeled at ~7M checkout events / ~19.5 TB Log Analytics ingest at Application Insights $2.30/GB.',
    remediation: {
      codeBefore: '            ["order_id"] = orderId,',
      codeAfter: '            ["order_channel"] = ClassifyChannel(ctx), // web|mobile|api|partner',
      explanation: 'Use a 4-value channel enum instead of the raw order id; pre-aggregation is restored and Log Analytics ingest stops scaling with order volume.',
    },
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
      'The x-user-id header is attacker-controllable and unbounded per end-user; each distinct value spawns a new OTel attribute set, and downstream backends (Prometheus, Datadog, Honeycomb) materialise it as an independent time series — Prometheus heads OOM near ~2M series and Datadog bills $0.05/series/mo.',
    costBasis:
      'Modeled at ~1M MAU / ~936k unique user.id attribute sets routed downstream to Datadog at $0.05/series/mo.',
    remediation: {
      codeBefore: '        KeyValue::new("user.id", user_id.to_string()),',
      codeAfter: '        KeyValue::new("user.tier", classify_tier(user_id)), // free|pro|enterprise',
      explanation: 'Hash-classify the user id into a 3-value tier enum at the edge; OTel attribute set cardinality becomes constant per route.',
    },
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
      'req.user.email is unbounded per customer; New Relic indexes every custom attribute as a facetable dimension on the Transaction event, inflating NRDB ingest billed per GB and silently truncating FACET queries past the 1k unique-value cap, which breaks downstream dashboards and alerts.',
    costBasis:
      'Modeled at ~150M Transaction events / ~130 TB NRDB ingest at New Relic Standard $0.35/GB.',
    remediation: {
      codeBefore: '  newrelic.addCustomAttribute(\'customerEmail\', req.user.email);',
      codeAfter: '  newrelic.addCustomAttribute(\'customerSegment\', req.user.segment); // smb|mid|enterprise',
      explanation: 'Tag the pre-computed customer segment instead of the raw email; FACET queries stay under the 1k cap and NRDB ingest is bounded.',
    },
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
      'user.id is unbounded per authenticated user and beeline-ruby indexes every add_field key as a queryable column; Honeycomb bills per event ingested and retention storage scales with unique high-cardinality dimensions, so user.id permanently inflates both ingest cost and retained-trace footprint.',
    costBasis:
      'Modeled at ~1B retained events tagged with unique user.id at Honeycomb Pro overage $0.000045/event-stored.',
    remediation: {
      codeBefore: '  Honeycomb.add_field("user.id", user.id)',
      codeAfter: '  Honeycomb.add_field("user.cohort", UserCohort.classify(user)) # trial|active|paying|churned|vip',
      explanation: 'Use a 5-bucket lifecycle cohort instead of the raw user id; per-event ingest cost flattens and retained traces stay aggregatable.',
    },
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
      'The authenticated user id lands in an X-Ray indexed annotation; X-Ray bills $5 per million indexed traces and indexed annotations multiply the searchable trace fan-out for every GetTraceSummaries filter query, so each new user permanently widens query cost and indexed-storage retention.',
    costBasis:
      'Modeled at ~3.3k traces/sec sustained / ~8.6B indexed-annotation traces at AWS X-Ray $5/M traces.',
    remediation: {
      codeBefore: '    $segment->addAnnotation(\'user_id\', $request->user()->getAuthIdentifier());',
      codeAfter: '    $segment->addMetadata(\'user_id\', $request->user()->getAuthIdentifier()); $segment->addAnnotation(\'user_tier\', $request->user()->tier()); // free|pro|enterprise',
      explanation: 'Move the raw id into unindexed metadata and annotate a 3-value tier; searchable cardinality collapses while keeping the id available for drill-down.',
    },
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
      'X-User-ID is unbounded per caller and written as an InfluxDB line-protocol tag; InfluxDB treats each unique tag value as a new series, exploding the TSI index in RAM, driving up TSM storage, and degrading query planning since every series fan-out is loaded before predicate evaluation.',
    costBasis:
      'Modeled at ~900k MAU / ~900k unique user_id tag series in the TSI index at InfluxDB Cloud Usage-Based $0.05/active-series/mo.',
    remediation: {
      codeBefore: '                 + ",user_id=" + user_id',
      codeAfter: '                 + ",user_tier=" + classify_tier(user_id) // free|pro|enterprise',
      explanation: 'Classify the user id into a 3-value tier before joining the line; the TSI index stays bounded and queries stop scanning a per-user series fan-out.',
    },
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
      'customerId from the session is unbounded per shopper; Kamon\'s Wavefront reporter forwards each TagSet as a distinct point-tag combination, multiplying billable PPS across both the counter and histogram series simultaneously, and Wavefront enforces a hard per-source PPS quota that drops points once exceeded.',
    costBasis:
      'Modeled at ~40k sustained PPS across counter + histogram series at Wavefront $1.10/k-PPS/mo.',
    remediation: {
      codeBefore: '    val tags = TagSet.of("region", req.region).withTag("customer_id", customerId)',
      codeAfter: '    val tags = TagSet.of("region", req.region).withTag("customer_tier", req.session.customerTier) // smb|mid|ent',
      explanation: 'Substitute a 3-value customer-tier resolved at session-load; PPS is bounded by region x tier and the per-source quota stops dropping points.',
    },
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
      'order.customerID is unbounded per shopper; GCP Cloud Monitoring bills each unique label combination as a separate time series at $0.2580/MiB ingested, and custom metrics are hard-capped at 10k active streams per project — writes beyond that are rejected, silently losing checkout latency data.',
    costBasis:
      'Modeled at ~170 GB monthly custom-metric ingest across per-customer label combinations at GCP Cloud Monitoring $0.2580/MiB.',
    remediation: {
      codeBefore: '                   "labels": ["region": order.region, "customer_id": order.customerID]],',
      codeAfter: '                   "labels": ["region": order.region, "customer_segment": order.customer.segment]], // smb|mid|ent',
      explanation: 'Send a 3-value customer segment instead of the raw id; active streams per project stay well below the 10k cap and ingest billing flattens.',
    },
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
      'order.id is unbounded per checkout; Sentry indexes every setTag value as a searchable dimension, so each unique order id inflates tag-key cardinality on the project and triggers per-event quota overage on the Flutter SDK once the indexed-tag budget is exhausted.',
    costBasis:
      'Modeled at ~1.4B mobile performance transactions tagged with unique order_id at Sentry $0.0258/k-transactions.',
    remediation: {
      codeBefore: '    scope.setTag(\'order_id\', order.id);',
      codeAfter: '    scope.setExtra(\'order_id\', order.id); scope.setTag(\'order_channel\', order.channel); // web|mobile|api',
      explanation: 'Move the raw id to unindexed setExtra and tag a 3-value channel; tag cardinality stays bounded while order id is still attached for triage.',
    },
  },
  ex: {
    language: 'ex',
    displayName: 'Elixir',
    filename: 'lib/checkout_web/telemetry.ex',
    code: [
      'defmodule CheckoutWeb.Telemetry do',
      '  import Telemetry.Metrics',
      '',
      '  def metrics, do: [',
      '    counter("checkout.order.placed.count",',
      '      reporter_options: [statsd_type: :counter],',
      '      tags: [:tenant_id, :order_id]',
      '    )',
      '  ]',
      'end',
    ].join('\n'),
    highlightLine: 7,
    taintHops: [
      { role: 'source', symbol: ':order_id', file: 'lib/checkout_web/telemetry.ex', line: 7 },
      { role: 'param', symbol: 'tags: [:tenant_id, :order_id]', file: 'lib/checkout_web/telemetry.ex', line: 7 },
      { role: 'sink', symbol: 'TelemetryMetricsStatsd -> Telegraf statsd input', file: 'lib/checkout_web/telemetry.ex', line: 6 },
    ],
    dollarEstimate: 44800,
    vendor: 'Telegraf',
    ruleId: 'MG-EX-TELEGRAF-008',
    whyRisky:
      'order_id is unbounded per checkout; TelemetryMetricsStatsd ships one DogStatsD line per (tenant_id, order_id) to Telegraf 8125, the statsd input materialises each tag set as a distinct InfluxDB series, and the inputs.statsd buffer drops points once UDP packet rate exceeds the parser budget.',
    costBasis:
      'Modeled at ~900k unique (tenant_id, order_id) statsd series shipped via Telegraf to InfluxDB Cloud at $0.05/active-series/mo.',
    remediation: {
      codeBefore: '      tags: [:tenant_id, :order_id]',
      codeAfter: '      tags: [:tenant_id, :order_status] # placed|paid|fulfilled|refunded|failed',
      explanation: 'Tag a 5-value order-status enum instead of the raw id; statsd parser stays inside its packet budget and InfluxDB series count is finite.',
    },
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
      'http_x_user_id is unbounded per visitor; nginx-lua-prometheus exports each label tuple to vmagent, creating one new VictoriaMetrics active time series per user_id with ongoing ingest, storage, and query-time merge cost — and VM applies hard per-tenant active-series limits that reject excess writes.',
    costBasis:
      'Modeled at ~900k MAU / ~900k unique user_id active series at VictoriaMetrics Cloud $0.05/active-series/mo.',
    remediation: {
      codeBefore: '  local user_id = ngx.var.http_x_user_id or ngx.var.cookie_session',
      codeAfter: '  local user_type = ngx.var.http_x_user_type or "anon" -- anon|authed|service|bot',
      explanation: 'Resolve a 4-value user_type upstream in OpenResty and label that instead; VM active-series count stays bounded and writes stop being rejected.',
    },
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
      'invoice.customer.id is unbounded per tenant; each unique value attached via Dynatrace DimensionList spawns a new metric series counted against DDU custom-metric ingest quotas, and exceeding the per-environment DDU budget causes Dynatrace to silently drop subsequent data points until the quota resets.',
    costBasis:
      'Modeled at ~32M DDUs/mo across the per-tenant invoice metric series at Dynatrace custom-metric $0.0014/DDU.',
    remediation: {
      codeBefore: '        Dimension.create("tenant_id", tenantId),',
      codeAfter: '        Dimension.create("tenant_tier", invoice.customer.tier.name), // STARTER|GROWTH|ENTERPRISE',
      explanation: 'Tag a 3-value tenant tier resolved from the customer record; DDU custom-metric ingest stays inside quota and no data points are dropped.',
    },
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
      'X-Customer-Id is unbounded per shopper and is interpolated into the AppDynamics custom-metric path passed to getMetricWriter; each distinct customer registers a new metric node permanently, blowing the per-agent custom-metric quota (default 200/agent) and triggering metric registration throttling.',
    costBasis:
      'Modeled at ~1.23k unique customer metric nodes past the 200/agent quota at AppDynamics Pro overage $50/custom-metric/mo.',
    remediation: {
      codeBefore: '    def metricPath = "Custom Metrics|Checkout|Customer|${customerId}|LatencyMs"',
      codeAfter: '    def metricPath = "Custom Metrics|Checkout|Tier|${request.customerTier}|LatencyMs" // smb|mid|ent',
      explanation: 'Bucket customers into a 3-value tier resolved at request time; metric nodes per agent stay within the 200-metric quota.',
    },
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
      'var.customer_id is an unbounded tenant identifier interpolated into a SignalFx detector filter() dimension; each customer spawns a separate MTS (Metric Time Series) billed per active MTS, and Terraform fans this out across every detector resource — cost scales as tenants x detectors rather than additively.',
    costBasis:
      'Modeled at ~780k active MTS = 100 detectors × ~7.8k customer ids at Splunk SignalFx $0.07/MTS/mo.',
    remediation: {
      codeBefore: "    A = data('api.request.duration', filter=filter('customer_id', '${var.customer_id}'))",
      codeAfter: "    A = data('api.request.duration', filter=filter('customer_tier', '${var.customer_tier}'))",
      explanation: 'Filter on a finite customer_tier variable (smb|mid|ent) instead of per-customer id; one detector covers each tier, MTS count is bounded.',
    },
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
      'ORDER_ID is unbounded per checkout and passed straight to CloudWatch PutMetricData as a Dimension Value; CloudWatch treats each unique (Service, OrderId) tuple as a distinct custom metric billed at $0.30/metric/mo, and these series are billed forever (custom metrics have no automatic expiry).',
    costBasis:
      'Modeled at ~204k unique (Service, OrderId) CloudWatch custom metrics at $0.30/metric/mo (no automatic expiry).',
    remediation: {
      codeBefore: '  --dimensions "Service=checkout,OrderId=${ORDER_ID}"',
      codeAfter: '  --dimensions "Service=checkout,Tenant=$(classify_tenant_tier "$EVENT_PAYLOAD")" # smb|mid|enterprise',
      explanation: 'Bucket per-order events into a 3-tier tenant dimension via a helper; custom metric count stays at 3 instead of growing with order volume.',
    },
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
      'order_id is an unbounded per-order identifier bound to a QuestDB SYMBOL column with CAPACITY 256; QuestDB rehashes the symbol table once distinct values exceed capacity, then writes a fresh on-disk partition index per day partition, exploding storage and degrading WAL ingest throughput.',
    costBasis:
      'Modeled at ~900k distinct order_id SYMBOL values forcing per-day partition index rebuild at QuestDB Cloud production-tier ~$50/k-symbol overage.',
    remediation: {
      codeBefore: '  order_id SYMBOL CAPACITY 256 CACHE,',
      codeAfter: '  service_tier SYMBOL CAPACITY 8 CACHE, -- free|pro|enterprise|internal',
      explanation: 'Replace per-order id with a small service_tier symbol; symbol table stays inside CAPACITY and WAL ingest stops paying the rehash penalty.',
    },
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
      'OrderId is unbounded per checkout; EMF promotes each unique dimension tuple into a distinct CloudWatch custom metric billed at $0.30/metric/mo with no automatic expiry, so every order permanently adds a new billable series and ListMetrics paging at query time grows linearly with order volume.',
    costBasis:
      'Modeled at ~195k unique (Service, OrderId) EMF-promoted CloudWatch custom metrics at $0.30/metric/mo.',
    remediation: {
      codeBefore: '      "Dimensions": [["Service", "OrderId"]],',
      codeAfter: '      "Dimensions": [["Service", "TenantTier"]],',
      explanation: 'Promote a finite TenantTier dimension (smb|mid|ent) instead of OrderId; EMF emits at most 3 custom metrics per service regardless of order volume.',
    },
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
      '${TENANT_USER_ID} is unbounded per user and is injected into Mimir\'s X-Scope-OrgID and external_labels.tenant_id; Mimir spawns a new tenant index per value, multiplying active series across the ingester ring, blowing the 1.5M per-user series limit, and forcing the compactor into per-tenant block proliferation.',
    costBasis:
      'Modeled at ~384M active series across the ingester ring (one tenant index per X-Scope-OrgID value) at Grafana Cloud Mimir Pro $0.16/k-active-series/mo.',
    remediation: {
      codeBefore: '      tenant_id: ${TENANT_USER_ID}',
      codeAfter: '      tenant_tier: ${TENANT_PLAN_TIER} # free|pro|enterprise',
      explanation: 'Use a 3-value plan tier for tenant_id (and X-Scope-OrgID); ingester ring sees 3 tenants instead of N, staying well inside the per-user series limit.',
    },
  },
};

export function getXraySample(lang: XraySampleLang): XraySample {
  return XRAY_SAMPLES[lang];
}
