export type XraySampleLang = 'go' | 'py' | 'ts' | 'java';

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
  vendor: 'Datadog' | 'Prometheus' | 'CloudWatch' | 'OTel';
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
};

export function getXraySample(lang: XraySampleLang): XraySample {
  return XRAY_SAMPLES[lang];
}
