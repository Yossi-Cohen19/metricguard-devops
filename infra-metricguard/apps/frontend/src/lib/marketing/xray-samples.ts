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

export type TaintRole = 'source' | 'param' | 'sink';

export interface TaintHop {
  role: TaintRole;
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
  taintHops: TaintHop[];
  vendor: string;
  platform: string;
  labelKind: string;
  ruleId: string;
  whyRisky: string;
  costLine: string;
  remediation: {
    /** Exact vulnerable line(s) from `code` being replaced. */
    codeBefore: string[];
    /** Bounded replacement line(s), approved in Stage 1.6. */
    codeAfter: string[];
    /** One-line UI subtitle for the recommended fix. */
    subtitle: string;
    /** Explanation of why the change bounds cardinality. */
    explanation: string;
  };
}

export const XRAY_SAMPLES: Record<XraySampleLang, XraySample> = {
  go: {
    language: "go",
    displayName: "Go",
    filename: "pkg/checkout/span.go",
    code: "package checkout\nimport \"net/http\"\nimport \"gopkg.in/DataDog/dd-trace-go.v1/ddtrace/tracer\"\nfunc startCheckoutSpan(r *http.Request) {\n  rawPath := r.URL.RequestURI()\n  span := tracer.StartSpan(\n    \"http.request\",\n    tracer.ResourceName(rawPath),\n  )\n  defer span.Finish()\n}",
    highlightLine: 8,
    taintHops: [
        {
            "role": "source",
            "symbol": "HTTP request URI read",
            "file": "pkg/checkout/span.go",
            "line": 5
        },
        {
            "role": "sink",
            "symbol": "URI assigned to Datadog resource name",
            "file": "pkg/checkout/span.go",
            "line": 8
        }
    ],
    vendor: "Datadog APM",
    platform: "Datadog APM",
    labelKind: "full URL path",
    ruleId: "MG-GO-372",
    whyRisky: "Datadog resource name is the raw request URI. Each unique raw URI can become a separate Datadog APM resource/tag tuple; Datadog custom-metric pricing depends on ingested and indexed metric volume.",
    costLine: "Each unique raw URI can become a separate Datadog APM resource/tag tuple; Datadog custom-metric pricing depends on ingested and indexed metric volume.",
    remediation: {
        "codeBefore": [
            "    tracer.ResourceName(rawPath),"
        ],
        "codeAfter": [
            "    tracer.ResourceName(\"POST /checkout\"),"
        ],
        "subtitle": "Map the request to a route template such as /cart/:id before setting the resource name.",
        "explanation": "The raw URI collapses to the registered checkout route template. Series growth follows the bounded route catalog instead of concrete request paths."
    },
  },
  py: {
    language: "py",
    displayName: "Python",
    filename: "app/telemetry.py",
    code: "from applicationinsights import TelemetryClient\nclient = TelemetryClient(\"ikey\")\ndef record_probe(request):\n    address = request.headers.get(\"X-Forwarded-For\", request.remote_addr)\n    props = {\n        \"client_ip\": address,\n        \"handler\": \"checkout\",\n    }\n    client.track_metric(\"checkout.probe\", 1, properties=props)\n    client.flush()",
    highlightLine: 9,
    taintHops: [
        {
            "role": "source",
            "symbol": "request-derived network address",
            "file": "app/telemetry.py",
            "line": 4
        },
        {
            "role": "param",
            "symbol": "stored as custom dimension value",
            "file": "app/telemetry.py",
            "line": 6
        },
        {
            "role": "sink",
            "symbol": "submitted through track_metric",
            "file": "app/telemetry.py",
            "line": 9
        }
    ],
    vendor: "Azure Monitor / Application Insights",
    platform: "Azure Monitor / Application Insights",
    labelKind: "client IP",
    ruleId: "MG-AZR-PY-001",
    whyRisky: "Application Insights custom dimension receives a client network address. Azure Monitor and Application Insights costs are primarily ingestion and retention driven; do not claim a per-label list price.",
    costLine: "Azure Monitor and Application Insights costs are primarily ingestion and retention driven; do not claim a per-label list price.",
    remediation: {
        "codeBefore": [
            "        \"client_ip\": address,"
        ],
        "codeAfter": [
            "        \"client_network\": \"private\" if address.startswith((\"10.\", \"192.168.\", \"172.\")) else \"public\","
        ],
        "subtitle": "Bucket the address to a coarse network class or move the raw value to logs/traces.",
        "explanation": "The raw network address collapses to a small network class. Cardinality is bounded by the class list, not by unique clients."
    },
  },
  ts: {
    language: "ts",
    displayName: "TypeScript",
    filename: "src/middleware/metrics.ts",
    code: "import { metrics } from \"@opentelemetry/api\";\nconst meter = metrics.getMeter(\"checkout\");\nconst counter = meter.createCounter(\"api.requests\");\nexport function record(req: Request) {\n  const forwarded = req.headers.get(\"x-forwarded-for\") ?? \"unknown\";\n  counter.add(1, {\n    \"client.address\": forwarded,\n    route: new URL(req.url).pathname,\n    method: req.method\n  });\n}",
    highlightLine: 7,
    taintHops: [
        {
            "role": "source",
            "symbol": "header value read from request",
            "file": "src/middleware/metrics.ts",
            "line": 5
        },
        {
            "role": "param",
            "symbol": "assigned to OTel client.address attribute",
            "file": "src/middleware/metrics.ts",
            "line": 7
        },
        {
            "role": "sink",
            "symbol": "attached to counter.add metric point",
            "file": "src/middleware/metrics.ts",
            "line": 6
        }
    ],
    vendor: "OpenTelemetry Metrics",
    platform: "OpenTelemetry Metrics",
    labelKind: "client address",
    ruleId: "MG-TS-OTEL-COUNTER-UUID-ATTRS",
    whyRisky: "OTel counter attributes include a request-scoped client address. For managed backends, high-cardinality OTel attributes usually multiply active time series or ingested metric points; pricing is backend-specific.",
    costLine: "For managed backends, high-cardinality OTel attributes usually multiply active time series or ingested metric points; pricing is backend-specific.",
    remediation: {
        "codeBefore": [
            "    \"client.address\": forwarded,",
            "    route: new URL(req.url).pathname,"
        ],
        "codeAfter": [
            "    \"network.class\": forwarded.startsWith(\"10.\") || forwarded.startsWith(\"192.168.\") ? \"private\" : \"public\",",
            "    route: \"checkout\","
        ],
        "subtitle": "Keep route and method, but drop or bucket the raw client address before metric export.",
        "explanation": "The request address and raw path collapse to bounded classes. Metric series no longer grow with client population or URL entropy."
    },
  },
  java: {
    language: "java",
    displayName: "Java",
    filename: "CheckoutMetrics.java",
    code: "import io.micrometer.core.instrument.Tag;\nimport java.util.List;\nList<Tag> tagsFor(Item item) {\n  String sku = item.sku();\n  return List.of(\n    Tag.of(\"sku\", sku),\n    Tag.of(\"region\", \"us\")\n  );\n}",
    highlightLine: 6,
    taintHops: [
        {
            "role": "source",
            "symbol": "per-item SKU read",
            "file": "CheckoutMetrics.java",
            "line": 4
        },
        {
            "role": "sink",
            "symbol": "assigned to Micrometer tag value",
            "file": "CheckoutMetrics.java",
            "line": 6
        }
    ],
    vendor: "Micrometer",
    platform: "Micrometer",
    labelKind: "SKU",
    ruleId: "MG-JAVA-025",
    whyRisky: "Micrometer Tag.of stores product SKU as a label. Micrometer itself is instrumentation; the cost impact lands in the export backend, commonly Prometheus/Grafana active-series volume.",
    costLine: "Micrometer itself is instrumentation; the cost impact lands in the export backend, commonly Prometheus/Grafana active-series volume.",
    remediation: {
        "codeBefore": [
            "    Tag.of(\"sku\", sku),"
        ],
        "codeAfter": [
            "    Tag.of(\"catalog\", \"checkout\"),"
        ],
        "subtitle": "Convert SKU to a bounded product family before tagging.",
        "explanation": "Per-SKU labels collapse to a stable catalog label. Series growth follows the bounded catalog taxonomy instead of the product catalog size."
    },
  },
  cs: {
    language: "cs",
    displayName: "C#",
    filename: "src/Telemetry/CheckoutTelemetry.cs",
    code: "using Microsoft.ApplicationInsights;\nusing Microsoft.ApplicationInsights.DataContracts;\nvoid TrackDevice(TelemetryClient client, string serial) {\n  var metric = new MetricTelemetry(\"device.boot\", 1);\n  metric.Properties[\"device_serial\"] = serial;\n  metric.Properties[\"firmware\"] = \"stable\";\n  client.TrackMetric(metric);\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "source",
            "symbol": "method receives per-device serial",
            "file": "src/Telemetry/CheckoutTelemetry.cs",
            "line": 3
        },
        {
            "role": "param",
            "symbol": "serial assigned to telemetry property",
            "file": "src/Telemetry/CheckoutTelemetry.cs",
            "line": 5
        },
        {
            "role": "sink",
            "symbol": "metric submitted to Application Insights",
            "file": "src/Telemetry/CheckoutTelemetry.cs",
            "line": 7
        }
    ],
    vendor: "Azure Application Insights",
    platform: "Azure Application Insights",
    labelKind: "device serial",
    ruleId: "MG-CS-003",
    whyRisky: "A device serial is stored in MetricTelemetry.Properties. Azure Application Insights is priced through Azure Monitor ingestion and retention dimensions; avoid a per-serial dollar claim.",
    costLine: "Azure Application Insights is priced through Azure Monitor ingestion and retention dimensions; avoid a per-serial dollar claim.",
    remediation: {
        "codeBefore": [
            "  metric.Properties[\"device_serial\"] = serial;"
        ],
        "codeAfter": [
            "  metric.Properties[\"firmware_channel\"] = \"stable\";"
        ],
        "subtitle": "Use model family, firmware channel, or deployment ring rather than raw serial.",
        "explanation": "The per-device serial collapses to a firmware channel already represented in the metric context. Application Insights dimensions scale with release channels instead of device count."
    },
  },
  rs: {
    language: "rs",
    displayName: "Rust",
    filename: "src/cloudwatch.rs",
    code: "use aws_sdk_cloudwatch::types::Dimension;\nfn session_dimension(session_token: String) -> Dimension {\n  let dimension = Dimension::builder()\n    .name(\"session_token\")\n    .value(session_token)\n    .build();\n  dimension\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "source",
            "symbol": "runtime token enters helper",
            "file": "src/cloudwatch.rs",
            "line": 2
        },
        {
            "role": "sink",
            "symbol": "token becomes CloudWatch dimension value",
            "file": "src/cloudwatch.rs",
            "line": 5
        }
    ],
    vendor: "AWS CloudWatch",
    platform: "AWS CloudWatch",
    labelKind: "session token",
    ruleId: "MG-RS-037",
    whyRisky: "CloudWatch Dimension.value receives a token-shaped runtime value. At AWS public pricing, 260k unique dimension combinations would map to roughly 260k custom metrics before tiering and prorating; CloudWatch documents $0.30/metric for the first 10,000 metrics.",
    costLine: "At AWS public pricing, 260k unique dimension combinations would map to roughly 260k custom metrics before tiering and prorating; CloudWatch documents $0.30/metric for the first 10,000 metrics.",
    remediation: {
        "codeBefore": [
            "    .name(\"session_token\")",
            "    .value(session_token)"
        ],
        "codeAfter": [
            "    .name(\"session_state\")",
            "    .value(if session_token.is_empty() { \"missing\" } else { \"present\" })"
        ],
        "subtitle": "Replace token with an authenticated/anonymous enum or drop it from metrics.",
        "explanation": "The token dimension collapses to a bounded session state. CloudWatch metric identity no longer contains one value per token."
    },
  },
  js: {
    language: "js",
    displayName: "JavaScript",
    filename: "tests/load/checkout.js",
    code: "import http from \"k6/http\";\nimport { Counter } from \"k6/metrics\";\nconst checkouts = new Counter(\"checkout_attempts\");\nexport default function () {\n  const checkoutId = `${__ENV.CHECKOUT_PREFIX}-${__ITER}`;\n  const res = http.get(`https://shop.example.test/cart/${checkoutId}`, {\n    tags: { checkout_id: checkoutId, flow: \"cart\" }\n  });\n  checkouts.add(res.status === 200 ? 1 : 0, { flow: \"cart\" });\n}",
    highlightLine: 7,
    taintHops: [
        {
            "role": "source",
            "symbol": "load-test iteration value builds checkout identifier",
            "file": "tests/load/checkout.js",
            "line": 5
        },
        {
            "role": "sink",
            "symbol": "identifier attached to k6 HTTP metric tags",
            "file": "tests/load/checkout.js",
            "line": 7
        }
    ],
    vendor: "k6",
    platform: "k6",
    labelKind: "checkout ID",
    ruleId: "MG-JS-K6-003",
    whyRisky: "k6 per-request tags include a dynamic checkout identifier. Grafana Cloud k6 and metrics backends are usage-based; this should be framed as cardinality amplification, not a fixed per-checkout fee.",
    costLine: "Grafana Cloud k6 and metrics backends are usage-based; this should be framed as cardinality amplification, not a fixed per-checkout fee.",
    remediation: {
        "codeBefore": [
            "    tags: { checkout_id: checkoutId, flow: \"cart\" }"
        ],
        "codeAfter": [
            "    tags: { checkout_flow: \"cart\" }"
        ],
        "subtitle": "Tag the scenario or flow, not the generated checkout identifier.",
        "explanation": "Generated checkout IDs collapse to the stable flow label. k6 HTTP metric tags stay bounded across iterations."
    },
  },
  rb: {
    language: "rb",
    displayName: "Ruby",
    filename: "app/observability/honeycomb.rb",
    code: "require \"honeycomb-beeline\"\ndef report_failure(span, err)\n  error_text = err.message\n  span.add_field(\"error.message\", error_text)\n  span.add_field(\"component\", \"billing\")\n  span.add_field(\"retryable\", err.respond_to?(:retryable?))\n  span.send\nend",
    highlightLine: 4,
    taintHops: [
        {
            "role": "source",
            "symbol": "raw exception message captured",
            "file": "app/observability/honeycomb.rb",
            "line": 3
        },
        {
            "role": "sink",
            "symbol": "message attached as Honeycomb field",
            "file": "app/observability/honeycomb.rb",
            "line": 4
        }
    ],
    vendor: "Honeycomb",
    platform: "Honeycomb",
    labelKind: "error message",
    ruleId: "MG-RB-052",
    whyRisky: "Honeycomb span field stores raw exception text. Honeycomb usage is event and metrics data point based; high-cardinality fields also make queries and breakdowns noisier.",
    costLine: "Honeycomb usage is event and metrics data point based; high-cardinality fields also make queries and breakdowns noisier.",
    remediation: {
        "codeBefore": [
            "  span.add_field(\"error.message\", error_text)"
        ],
        "codeAfter": [
            "  span.add_field(\"error.class\", err.class.name)"
        ],
        "subtitle": "Use exception class and a bounded error family instead of raw message text.",
        "explanation": "Free-form exception text collapses to code-defined exception classes. Breakdown values stop growing with runtime message content."
    },
  },
  php: {
    language: "php",
    displayName: "PHP",
    filename: "public/invoice.php",
    code: "<?php\nfunction record_invoice($invoice) {\n    $invoiceNumber = $_GET[\"invoice_number\"] ?? $invoice->number();\n    newrelic_add_custom_parameter(\"invoice_number\", $invoiceNumber);\n    newrelic_add_custom_parameter(\"region\", \"us-east-1\");\n    newrelic_name_transaction(\"Billing/Invoice\");\n    return $invoiceNumber;\n}\n?>",
    highlightLine: 4,
    taintHops: [
        {
            "role": "source",
            "symbol": "invoice number read from request fallback",
            "file": "public/invoice.php",
            "line": 3
        },
        {
            "role": "sink",
            "symbol": "invoice number becomes New Relic custom parameter",
            "file": "public/invoice.php",
            "line": 4
        }
    ],
    vendor: "New Relic",
    platform: "New Relic",
    labelKind: "invoice number",
    ruleId: "MG-PHP-032",
    whyRisky: "New Relic custom parameter receives an invoice number from the request. New Relic pricing is data-ingest based; frame this as indexed attribute growth and query cardinality, not a per-attribute list price.",
    costLine: "New Relic pricing is data-ingest based; frame this as indexed attribute growth and query cardinality, not a per-attribute list price.",
    remediation: {
        "codeBefore": [
            "    newrelic_add_custom_parameter(\"invoice_number\", $invoiceNumber);"
        ],
        "codeAfter": [
            "    newrelic_add_custom_parameter(\"invoice_status\", $invoice->status());"
        ],
        "subtitle": "Record invoice state or amount bucket; keep the exact invoice in logs with retention controls.",
        "explanation": "Invoice numbers collapse to a bounded status enum. New Relic facets remain tied to workflow state instead of individual invoices."
    },
  },
  cpp: {
    language: "cpp",
    displayName: "C++",
    filename: "src/metrics/influx_writer.cc",
    code: "#include <influxdb.hpp>\nvoid writeDevice(influxdb::Point point, const Reading& reading) {\n  auto serial = reading.device_serial;\n  point.addTag(\"device_serial\", serial);\n  point.addTag(\"region\", \"us\");\n  point.addField(\"temperature\", reading.temperature);\n  influx.write(std::move(point));\n}",
    highlightLine: 4,
    taintHops: [
        {
            "role": "source",
            "symbol": "device serial read from telemetry payload",
            "file": "src/metrics/influx_writer.cc",
            "line": 3
        },
        {
            "role": "sink",
            "symbol": "serial assigned to InfluxDB tag",
            "file": "src/metrics/influx_writer.cc",
            "line": 4
        }
    ],
    vendor: "InfluxDB",
    platform: "InfluxDB",
    labelKind: "device serial",
    ruleId: "MG-CPP-051",
    whyRisky: "InfluxDB point tags include a raw device serial. InfluxDB Cloud pricing is usage-based across data in, storage, queries, and data out; high-cardinality tags increase series and storage pressure.",
    costLine: "InfluxDB Cloud pricing is usage-based across data in, storage, queries, and data out; high-cardinality tags increase series and storage pressure.",
    remediation: {
        "codeBefore": [
            "  point.addTag(\"device_serial\", serial);"
        ],
        "codeAfter": [
            "  point.addTag(\"device_model\", reading.model);"
        ],
        "subtitle": "Tag by model or fleet, and store serial as a field only when query patterns require it.",
        "explanation": "Per-device serials collapse to model names. InfluxDB series growth follows the bounded fleet catalog instead of individual devices."
    },
  },
  scala: {
    language: "scala",
    displayName: "Scala",
    filename: "src/main/scala/PaymentMetrics.scala",
    code: "import kamon.Kamon\ndef recordPayment(payment: Payment): Unit = {\n  val paymentMethod = payment.methodId\n  Kamon.counter(\"payment.authorization\")\n    .withTag(\"payment_method_id\", paymentMethod)\n    .withTag(\"region\", \"us\")\n    .increment()\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "source",
            "symbol": "per-method identifier read from payment object",
            "file": "src/main/scala/PaymentMetrics.scala",
            "line": 3
        },
        {
            "role": "sink",
            "symbol": "identifier becomes Kamon tag value",
            "file": "src/main/scala/PaymentMetrics.scala",
            "line": 5
        }
    ],
    vendor: "Kamon",
    platform: "Kamon",
    labelKind: "payment method ID",
    ruleId: "MG-SC-001",
    whyRisky: "Kamon counter is refined by payment method identifier. Kamon exports to downstream metric stores; cost depends on the backend, but this shape multiplies active series.",
    costLine: "Kamon exports to downstream metric stores; cost depends on the backend, but this shape multiplies active series.",
    remediation: {
        "codeBefore": [
            "    .withTag(\"payment_method_id\", paymentMethod)"
        ],
        "codeAfter": [
            "    .withTag(\"payment_method_type\", payment.methodType.toString)"
        ],
        "subtitle": "Normalize to card, wallet, bank_transfer, or unknown before tagging.",
        "explanation": "Payment method identifiers collapse to bounded method types. Kamon time-series count follows product-supported payment classes."
    },
  },
  swift: {
    language: "swift",
    displayName: "Swift",
    filename: "Sources/Metrics/CloudMonitoring.swift",
    code: "import GoogleCloudMonitoring\nfunc writeMetric(series: TimeSeries, installId: String) {\n  var metric = series.metric\n  metric?.labels[\"install_id\"] = installId\n  metric?.labels[\"screen\"] = \"checkout\"\n  series.metric = metric\n  monitoring.createTimeSeries([series])\n}",
    highlightLine: 4,
    taintHops: [
        {
            "role": "source",
            "symbol": "install identifier enters metric writer",
            "file": "Sources/Metrics/CloudMonitoring.swift",
            "line": 2
        },
        {
            "role": "sink",
            "symbol": "identifier assigned to Cloud Monitoring label",
            "file": "Sources/Metrics/CloudMonitoring.swift",
            "line": 4
        }
    ],
    vendor: "Google Cloud Monitoring",
    platform: "Google Cloud Monitoring",
    labelKind: "mobile install ID",
    ruleId: "MG-SWIFT-045",
    whyRisky: "Google Cloud Monitoring labels include a mobile installation identifier. Google Cloud charges for custom metrics and user-defined log-based metrics; exact impact depends on ingestion and time-series volume.",
    costLine: "Google Cloud charges for custom metrics and user-defined log-based metrics; exact impact depends on ingestion and time-series volume.",
    remediation: {
        "codeBefore": [
            "  metric?.labels[\"install_id\"] = installId"
        ],
        "codeAfter": [
            "  metric?.labels[\"platform\"] = \"ios\""
        ],
        "subtitle": "Keep screen or app version; move install ID to traces or logs.",
        "explanation": "The mobile installation ID collapses to a bounded platform dimension. Cloud Monitoring labels keep useful product segmentation without tracking individual installs."
    },
  },
  dart: {
    language: "dart",
    displayName: "Dart",
    filename: "lib/telemetry/sentry_tags.dart",
    code: "import 'package:sentry_flutter/sentry_flutter.dart';\nFuture<void> tagPushToken(String token) async {\n  final transaction = Sentry.startTransaction('push.delivery', 'task');\n  final channel = 'promotions';\n  transaction.setTag('fcm_token', token);\n  transaction.setTag('channel', channel);\n  await transaction.finish(status: const SpanStatus.ok());\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "source",
            "symbol": "push token enters helper",
            "file": "lib/telemetry/sentry_tags.dart",
            "line": 2
        },
        {
            "role": "sink",
            "symbol": "token assigned to Sentry transaction tag",
            "file": "lib/telemetry/sentry_tags.dart",
            "line": 5
        }
    ],
    vendor: "Sentry",
    platform: "Sentry",
    labelKind: "FCM token",
    ruleId: "MG-DART-043",
    whyRisky: "Sentry transaction tag stores a push token. Sentry bills by processed data categories; this row should emphasize index/tag noise and event volume rather than a per-token fee.",
    costLine: "Sentry bills by processed data categories; this row should emphasize index/tag noise and event volume rather than a per-token fee.",
    remediation: {
        "codeBefore": [
            "  transaction.setTag('fcm_token', token);"
        ],
        "codeAfter": [
            "  transaction.setTag('notification_channel', channel);"
        ],
        "subtitle": "Tag channel or notification type; never tag the raw push token.",
        "explanation": "The push token collapses to the bounded notification channel already present in the sample. Sentry tag cardinality follows campaign/channel taxonomy instead of registered devices."
    },
  },
  ex: {
    language: "ex",
    displayName: "Elixir",
    filename: "lib/metrics.ex",
    code: "defmodule Metrics do\n  def publish(order) do\n    routing_key = order.routing_key\n    tags = [\"routing_key:#{routing_key}\", \"queue:checkout\"]\n    Statix.increment(\"queue.delivery\", 1, tags: tags)\n    :ok\n  end\nend",
    highlightLine: 4,
    taintHops: [
        {
            "role": "source",
            "symbol": "message routing key read",
            "file": "lib/metrics.ex",
            "line": 3
        },
        {
            "role": "param",
            "symbol": "routing key interpolated into StatsD tag",
            "file": "lib/metrics.ex",
            "line": 4
        },
        {
            "role": "sink",
            "symbol": "tag sent with metric",
            "file": "lib/metrics.ex",
            "line": 5
        }
    ],
    vendor: "Statix / StatsD",
    platform: "Statix / StatsD",
    labelKind: "routing key",
    ruleId: "MG-EX-004",
    whyRisky: "Statix tag interpolates a message routing key. StatsD cost depends on the receiving backend; this example should be framed as metric series multiplication.",
    costLine: "StatsD cost depends on the receiving backend; this example should be framed as metric series multiplication.",
    remediation: {
        "codeBefore": [
            "    tags = [\"routing_key:#{routing_key}\", \"queue:checkout\"]"
        ],
        "codeAfter": [
            "    tags = [\"routing_class:checkout\", \"queue:checkout\"]"
        ],
        "subtitle": "Tag by queue family or exchange, not the raw routing key.",
        "explanation": "Arbitrary routing keys collapse to a stable routing class. StatsD series count follows queue topology rather than message subjects."
    },
  },
  lua: {
    language: "lua",
    displayName: "Lua",
    filename: "nginx/metrics.lua",
    code: "local prometheus = require(\"prometheus\").init(\"prometheus_metrics\")\nlocal latency = prometheus:histogram(\n  \"upstream_latency_seconds\",\n  \"Upstream latency by upstream host\",\n  {\"upstream_host\"}\n)\nlocal upstream = ngx.var.upstream_addr\nlatency:observe(ngx.now() - ngx.req.start_time(), {upstream})",
    highlightLine: 8,
    taintHops: [
        {
            "role": "source",
            "symbol": "NGINX runtime upstream address read",
            "file": "nginx/metrics.lua",
            "line": 7
        },
        {
            "role": "sink",
            "symbol": "address emitted as Prometheus label value",
            "file": "nginx/metrics.lua",
            "line": 8
        }
    ],
    vendor: "nginx-lua-prometheus",
    platform: "nginx-lua-prometheus",
    labelKind: "upstream host",
    ruleId: "MG-LUA-001",
    whyRisky: "OpenResty exports upstream host as a Prometheus label value. Self-hosted Prometheus has no vendor bill by default, but upstream-host cardinality increases active series, memory, and remote-write volume.",
    costLine: "Self-hosted Prometheus has no vendor bill by default, but upstream-host cardinality increases active series, memory, and remote-write volume.",
    remediation: {
        "codeBefore": [
            "  {\"upstream_host\"}",
            "latency:observe(ngx.now() - ngx.req.start_time(), {upstream})"
        ],
        "codeAfter": [
            "  {\"upstream_pool\"}",
            "latency:observe(ngx.now() - ngx.req.start_time(), {\"checkout\"})"
        ],
        "subtitle": "Tag by upstream pool or service name instead of host:port.",
        "explanation": "Ephemeral upstream host values collapse to a stable pool label. Prometheus series no longer grow with individual host:port targets."
    },
  },
  kt: {
    language: "kt",
    displayName: "Kotlin",
    filename: "app/src/main/java/CheckoutTrace.kt",
    code: "import com.google.firebase.perf.metrics.Trace\nfun recordCheckout(trace: Trace, request: CheckoutRequest) {\n    val endpoint = request.path\n    trace.putAttribute(\"path\", endpoint)\n    trace.putAttribute(\"screen\", \"checkout\")\n    trace.incrementMetric(\"attempts\", 1)\n    trace.stop()\n}",
    highlightLine: 4,
    taintHops: [
        {
            "role": "source",
            "symbol": "raw route path read from request",
            "file": "app/src/main/java/CheckoutTrace.kt",
            "line": 3
        },
        {
            "role": "sink",
            "symbol": "path assigned to Firebase Performance trace attribute",
            "file": "app/src/main/java/CheckoutTrace.kt",
            "line": 4
        }
    ],
    vendor: "Firebase Performance",
    platform: "Firebase Performance",
    labelKind: "route path",
    ruleId: "MG-KT-061",
    whyRisky: "Firebase Performance trace attribute stores a raw route path. Firebase/Google observability pricing should be stated as usage and cardinality impact, not a fixed per-route fee.",
    costLine: "Firebase/Google observability pricing should be stated as usage and cardinality impact, not a fixed per-route fee.",
    remediation: {
        "codeBefore": [
            "    trace.putAttribute(\"path\", endpoint)"
        ],
        "codeAfter": [
            "    trace.putAttribute(\"route\", \"checkout\")"
        ],
        "subtitle": "Use a route template or screen enum.",
        "explanation": "Raw route paths collapse to a route class. Firebase Performance attributes remain bounded by the application route map."
    },
  },
  groovy: {
    language: "groovy",
    displayName: "Groovy",
    filename: "Jenkinsfile",
    code: "def submitDeployMetric(api, build) {\n  def sha = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()\n  api.incrementCounter(\n    'deploy.completed',\n    ['commit_sha:' + sha, 'service:billing']\n  )\n  return build.number\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "source",
            "symbol": "commit SHA read from git",
            "file": "Jenkinsfile",
            "line": 2
        },
        {
            "role": "sink",
            "symbol": "SHA concatenated into Datadog tag",
            "file": "Jenkinsfile",
            "line": 5
        }
    ],
    vendor: "Datadog Jenkins",
    platform: "Datadog Jenkins",
    labelKind: "commit SHA",
    ruleId: "MG-GROOVY-014",
    whyRisky: "Jenkins Datadog metric tag includes the full commit SHA. Datadog custom metrics are sensitive to unique tag combinations; commit SHA tags can create one series per deploy.",
    costLine: "Datadog custom metrics are sensitive to unique tag combinations; commit SHA tags can create one series per deploy.",
    remediation: {
        "codeBefore": [
            "    ['commit_sha:' + sha, 'service:billing']"
        ],
        "codeAfter": [
            "    ['release_channel:prod', 'service:billing']"
        ],
        "subtitle": "Tag deploy ring or release channel; keep SHA in deployment metadata.",
        "explanation": "Commit SHAs collapse to a stable release channel. Datadog tag combinations no longer add a new value for every deploy."
    },
  },
  hcl: {
    language: "hcl",
    displayName: "HCL",
    filename: "alerts/newrelic.tf",
    code: "resource \"newrelic_nrql_alert_condition\" \"slow_account\" {\n  policy_id = newrelic_alert_policy.core.id\n  name      = \"slow checkout by account\"\n  nrql {\n    query = \"SELECT average(duration) FROM Transaction FACET account_id\"\n  }\n  critical { threshold = 1.5 }\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "sink",
            "symbol": "NRQL groups transaction stream by account identifier",
            "file": "alerts/newrelic.tf",
            "line": 5
        }
    ],
    vendor: "New Relic NRQL",
    platform: "New Relic NRQL",
    labelKind: "account ID",
    ruleId: "MG-HCL-067",
    whyRisky: "Terraform alert condition facets on account_id. New Relic bills by data ingest; this row should avoid claiming a per-facet fee and focus on query/index cardinality.",
    costLine: "New Relic bills by data ingest; this row should avoid claiming a per-facet fee and focus on query/index cardinality.",
    remediation: {
        "codeBefore": [
            "    query = \"SELECT average(duration) FROM Transaction FACET account_id\""
        ],
        "codeAfter": [
            "    query = \"SELECT average(duration) FROM Transaction FACET plan\""
        ],
        "subtitle": "Facet by plan, region, or bounded account segment.",
        "explanation": "Per-account facets collapse to the bounded plan catalog. New Relic query groups stop scaling with customer count."
    },
  },
  sh: {
    language: "sh",
    displayName: "Shell",
    filename: "scripts/push_graphite.sh",
    code: "#!/usr/bin/env bash\nset -euo pipefail\nAPP=\"checkout\"\nTHREAD_ID=\"$(cat /proc/self/stat | awk '{print $1}')\"\nVALUE=\"${1:-1}\"\nMETRIC=\"${APP}.${THREAD_ID}.latency\"\nprintf \"%s %s %s\\n\" \"$METRIC\" \"$VALUE\" \"$(date +%s)\" \\\n  | nc -w 1 graphite.internal 2003",
    highlightLine: 6,
    taintHops: [
        {
            "role": "source",
            "symbol": "runtime process identifier read",
            "file": "scripts/push_graphite.sh",
            "line": 4
        },
        {
            "role": "param",
            "symbol": "identifier embedded in Graphite metric path",
            "file": "scripts/push_graphite.sh",
            "line": 6
        },
        {
            "role": "sink",
            "symbol": "path sent to Graphite",
            "file": "scripts/push_graphite.sh",
            "line": 8
        }
    ],
    vendor: "Graphite",
    platform: "Graphite",
    labelKind: "thread ID path segment",
    ruleId: "MG-SHELL-053",
    whyRisky: "Graphite metric path embeds a process/thread identifier. Graphite creates storage paths per metric name; this can explode file count and retention footprint even without a SaaS meter.",
    costLine: "Graphite creates storage paths per metric name; this can explode file count and retention footprint even without a SaaS meter.",
    remediation: {
        "codeBefore": [
            "METRIC=\"${APP}.${THREAD_ID}.latency\""
        ],
        "codeAfter": [
            "METRIC=\"${APP}.worker.latency\""
        ],
        "subtitle": "Keep process identity in logs; emit metrics under a stable worker class path.",
        "explanation": "Runtime thread IDs collapse to a stable worker path. Graphite storage paths stop growing with process identifiers."
    },
  },
  sql: {
    language: "sql",
    displayName: "SQL",
    filename: "queries/device_errors.sql",
    code: "CREATE CONTINUOUS QUERY cq_device_errors ON ops\nBEGIN\n  SELECT count(error_code)\n  INTO ops.autogen.device_errors\n  FROM ops.autogen.raw_events\n  WHERE service = 'checkout'\n  GROUP BY time(1m), order_number\nEND;",
    highlightLine: 7,
    taintHops: [
        {
            "role": "sink",
            "symbol": "continuous query groups by per-device tag",
            "file": "queries/device_errors.sql",
            "line": 7
        }
    ],
    vendor: "InfluxDB Continuous Query",
    platform: "InfluxDB Continuous Query",
    labelKind: "order number group",
    ruleId: "MG-SQL-066",
    whyRisky: "Continuous query groups downsampled series by order number. InfluxDB Cloud pricing includes data in, storage, and query dimensions; downsampling by order number can create durable derived series.",
    costLine: "InfluxDB Cloud pricing includes data in, storage, and query dimensions; downsampling by order number can create durable derived series.",
    remediation: {
        "codeBefore": [
            "  GROUP BY time(1m), order_number"
        ],
        "codeAfter": [
            "  GROUP BY time(1m), order_status"
        ],
        "subtitle": "Group by order status, fulfillment channel, or another bounded operations tag in continuous queries.",
        "explanation": "Order numbers collapse to a bounded order-status tag. Continuous-query output stops producing one derived series per order."
    },
  },
  json: {
    language: "json",
    displayName: "JSON",
    filename: "emf/checkout.json",
    code: "{\n  \"_aws\": {\n    \"CloudWatchMetrics\": [{\n      \"Namespace\": \"Checkout\",\n      \"Dimensions\": [[\"container_id\", \"service\"]],\n      \"Metrics\": [{ \"Name\": \"LatencyMs\", \"Unit\": \"Milliseconds\" }]\n    }]\n  },\n  \"container_id\": \"${ECS_CONTAINER_ID}\",\n  \"service\": \"checkout\",\n  \"LatencyMs\": 42\n}",
    highlightLine: 5,
    taintHops: [
        {
            "role": "source",
            "symbol": "container_id declared as CloudWatch dimension",
            "file": "emf/checkout.json",
            "line": 5
        },
        {
            "role": "sink",
            "symbol": "runtime container identifier emitted as value",
            "file": "emf/checkout.json",
            "line": 9
        }
    ],
    vendor: "CloudWatch EMF",
    platform: "CloudWatch EMF",
    labelKind: "container ID",
    ruleId: "MG-JSON-EMF-001",
    whyRisky: "EMF dimension set includes container_id. CloudWatch treats each unique dimension combination as a custom metric; public pricing documents $0.30/metric for the first 10,000 metrics with tiering after that.",
    costLine: "CloudWatch treats each unique dimension combination as a custom metric; public pricing documents $0.30/metric for the first 10,000 metrics with tiering after that.",
    remediation: {
        "codeBefore": [
            "      \"Dimensions\": [[\"container_id\", \"service\"]],",
            "  \"container_id\": \"${ECS_CONTAINER_ID}\","
        ],
        "codeAfter": [
            "      \"Dimensions\": [[\"task_family\", \"service\"]],",
            "  \"task_family\": \"checkout-worker\","
        ],
        "subtitle": "Use service, cluster, task family, or deployment stage; avoid ephemeral container identity.",
        "explanation": "Ephemeral container IDs collapse to a stable task family. CloudWatch metric identity follows deploy topology instead of container churn."
    },
  },
  yaml: {
    language: "yaml",
    displayName: "YAML",
    filename: "prometheus/remote-write.yaml",
    code: "global:\n  external_labels:\n    cluster: prod\nscrape_configs:\n  - job_name: checkout\n    static_configs:\n      - targets: [\"checkout:9100\"]\nremote_write:\n  - url: https://mimir.example/api/v1/push\n    queue_config:\n      max_shards: 64",
    highlightLine: 8,
    taintHops: [
        {
            "role": "source",
            "symbol": "scrape labels collected from target",
            "file": "prometheus/remote-write.yaml",
            "line": 4
        },
        {
            "role": "param",
            "symbol": "remote_write forwards label set",
            "file": "prometheus/remote-write.yaml",
            "line": 8
        },
        {
            "role": "sink",
            "symbol": "labels sent to Mimir endpoint without write relabeling",
            "file": "prometheus/remote-write.yaml",
            "line": 9
        }
    ],
    vendor: "Grafana Mimir remote_write",
    platform: "Grafana Mimir remote_write",
    labelKind: "all scraped labels",
    ruleId: "MG-YAML-041",
    whyRisky: "Prometheus remote_write forwards labels without a relabel filter. Grafana Cloud metrics usage is based on active series and data points per minute; for self-hosted Mimir, the impact is storage, index, and query load.",
    costLine: "Grafana Cloud metrics usage is based on active series and data points per minute; for self-hosted Mimir, the impact is storage, index, and query load.",
    remediation: {
        "codeBefore": [
            "remote_write:",
            "  - url: https://mimir.example/api/v1/push",
            "    queue_config:",
            "      max_shards: 64"
        ],
        "codeAfter": [
            "remote_write:",
            "  - url: https://mimir.example/api/v1/push",
            "    write_relabel_configs:",
            "      - regex: \"request_id|trace_id|session_id|pod_uid|container_id\"",
            "        action: labeldrop",
            "    queue_config:",
            "      max_shards: 64"
        ],
        "subtitle": "Add write_relabel_configs to drop request, trace, session, and pod-instance labels before remote_write.",
        "explanation": "Write relabeling drops unbounded label names before remote storage. Mimir active series track service topology instead of request and pod-instance entropy."
    },
  },
};

export function getXraySample(lang: XraySampleLang): XraySample {
  return XRAY_SAMPLES[lang];
}
