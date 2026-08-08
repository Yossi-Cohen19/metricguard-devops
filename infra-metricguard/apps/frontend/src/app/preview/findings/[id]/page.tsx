// Public preview of a single Finding detail — no auth, fixture-backed.
//
// D4: mounts the animated source → sink taint trace
// (<FindingTaintTrace />) against a sample FindingDetail so the real-reading
// trace can be demoed without a SaaS row. Mirrors the wrapper chrome of
// /preview/findings (preview banner + sign-up CTA). Same FindingDetail shape
// the /findings/[id] dashboard page receives from the SaaS API.
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronDown, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FindingClassificationBadge } from "@/components/findings/finding-classification-badge";
import { FindingRemediationCard } from "@/components/findings/finding-remediation-card";
import { FindingTaintTrace } from "@/components/findings/finding-taint-trace.client";
import type { FindingDetail } from "@/lib/api";

export const metadata = {
  title: "MetricGuard — Finding Detail Preview",
  description: "Sample finding with an animated source → sink taint trace.",
  robots: { index: false, follow: false },
};

// Sample finding — same shape the SaaS API returns for /findings/[id]. The
// taint_path drives the source/token of the trace; evidence.ssa_trace and
// dfa_reasoning feed the real stage annotations; classification +
// estimated_monthly_cost feed the verdict.
const BEFORE_ONLY_FIXTURE: FindingDetail = {
  id: "f-preview-001",
  report_id: "r-preview",
  org_id: "org-preview",
  rule_id: "MG-PY-004",
  severity: "critical",
  message:
    "Prometheus metric 'grafana_operator_reconcile_total' uses a raw request path label, creating unbounded series cardinality.",
  repository: "grafana-operator",
  file_path: "controllers/metrics.py",
  start_line: 118,
  end_line: 123,
  confidence: 0.94,
  is_true_positive: null,
  engine_name: "metricguard-dfa",
  engine_version: "1.0.0",
  dfa_trace: null,
  code_before: [`RECONCILE_TOTAL.labels(
    namespace=namespace,
    grafana=grafana_name,
    path=request.path,
).inc()`],
  code_after: [],
  remediation_hint:
    "Replace the raw path label with a bounded route template or remove it from the metric. Keep request-level path analysis in logs or traces.",
  estimated_monthly_cost: 8400,
  cost_withheld: false,
  metric_cardinality: 2_400_000,
  status: "open",
  jira_issue_key: "",
  fingerprint: "a1b2c3d4e5f6",
  owner: "@platform-team",
  label_name: "path",
  metric_name: "grafana_operator_reconcile_total",
  scan_tier: "enterprise",
  category: "DYNAMIC_LABEL_VALUE",
  created_at: "2026-03-15T14:23:00Z",
  resolved_at: null,
  classification: "TRUE_DANGER",
  matched_gate: "ssa_validated",
  ssa_sink: "prometheus_client.Counter.labels → path label",
  taint_path: [
    "request.path",
    "RECONCILE_TOTAL.labels",
    "Counter.inc",
  ],
  evidence: {
    ssa_trace: [
      "source: request.path — raw HTTP path",
      "propagated via: path keyword argument",
      "sink: prometheus_client.Counter.labels(...).inc()",
    ],
    dfa_reasoning: [
      "Variable 'path' not in _KNOWN_BOUNDED_NAMES",
      "No route-template or closed set guard detected in scope",
      "Cardinality estimate > 100 k threshold (DFA state: S3:ALERT)",
    ],
    archetype_rationale:
      "Matches raw-path archetype: HTTP route source reaches a metric label slot.",
  },
  label_or_tag_name: "path",
};

const WITH_AFTER_FIXTURE: FindingDetail = {
  ...BEFORE_ONLY_FIXTURE,
  id: "f-preview-with-after",
  rule_id: "MG-GO-001",
  message:
    "Prometheus metric 'http_requests_total' uses unbounded label 'user_id' creating infinite cardinality.",
  repository: "payments-ledger",
  file_path: "internal/metrics/prometheus.go",
  start_line: 42,
  end_line: 48,
  code_before: [`var httpRequestsTotal = prometheus.NewCounterVec(
    prometheus.CounterOpts{
        Name: "http_requests_total",
        Help: "Total HTTP requests",
    },
    []string{"method", "status", "path", "user_id"},
)`],
  code_after: [`var httpRequestsTotal = prometheus.NewCounterVec(
    prometheus.CounterOpts{
        Name: "http_requests_total",
        Help: "Total HTTP requests",
    },
    []string{"method", "status", "path"},
)

// Track per-user metrics separately with bounded cardinality
var httpRequestsByUserBucket = prometheus.NewHistogramVec(
    prometheus.HistogramOpts{
        Name:    "http_requests_by_user_bucket",
        Help:    "HTTP requests bucketed by user hash",
        Buckets: prometheus.ExponentialBuckets(1, 2, 8),
    },
    []string{"user_bucket"},
)`],
  remediation_hint:
    "Replace the high-cardinality 'user_id' label with a bounded bucket label. Use a hash-based approach or remove the label entirely if per-user tracking is not required at the metric level.",
  label_name: "user_id",
  metric_name: "http_requests_total",
  ssa_sink: "prometheus.CounterVec.With → user_id label",
  taint_path: [
    "gin.Context.Query",
    "labelVals",
    "prometheus.CounterVec.With",
  ],
  evidence: {
    ssa_trace: [
      'source: gin.Context.Query("user_id") — untrusted HTTP query param',
      'propagated via: labelVals := map[string]string{"user_id": userID}',
      "sink: prometheus.CounterVec.With(labelVals).Inc()",
    ],
    dfa_reasoning: [
      "Variable 'user_id' not in _KNOWN_BOUNDED_NAMES",
      "No enum/switch/const guard detected in scope",
      "Cardinality estimate > 100 k threshold (DFA state: S3:ALERT)",
    ],
    archetype_rationale:
      "Matches 'user_id_like' archetype: suffix _id + HTTP context source",
  },
  label_or_tag_name: "user_id",
};

export default async function PreviewFindingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const finding = id === "with-after" ? WITH_AFTER_FIXTURE : BEFORE_ONLY_FIXTURE;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-amber-800 dark:text-warning">
            <Shield aria-hidden="true" className="h-4 w-4" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-slate-700 dark:text-muted-foreground">
              · sample finding — sign up to scan your own repos.
            </span>
          </div>
          <Button asChild size="sm" className="gap-2">
            <Link href="/sign-up">
              Get started
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        <Link
          href="/preview/findings"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Findings
        </Link>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words font-mono text-xl font-bold">{finding.rule_id}</h1>
            <FindingClassificationBadge
              classification={finding.classification}
              matchedGate={finding.matched_gate}
            />
            <span className="inline-flex items-center rounded-full border border-severity-critical/40 bg-severity-critical/10 px-2 py-0.5 text-xs font-semibold text-red-700 dark:text-severity-critical">
              {finding.severity}
            </span>
          </div>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            {finding.message}
          </p>
        </div>

        {/* D4 — animated source → sink taint trace. */}
        <FindingTaintTrace finding={finding} />

        <FindingRemediationCard
          remediationHint={finding.remediation_hint}
          codeBefore={finding.code_before}
          codeAfter={finding.code_after}
          filePath={finding.file_path}
          startLine={finding.start_line}
        />

        {/* Taint path + evidence accordion for parity with the dashboard. */}
        {finding.taint_path && finding.taint_path.length > 0 && (
          <div className="rounded-lg border border-border bg-card/50 px-4 py-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Taint Path
            </p>
            <ol className="flex flex-wrap items-center gap-1 font-mono text-xs">
              {finding.taint_path.map((hop, i) => (
                <li key={i} className="flex items-center gap-1">
                  {i > 0 && <span className="text-muted-foreground">→</span>}
                  <span>{hop}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {finding.evidence &&
          (finding.evidence.ssa_trace?.length ||
            finding.evidence.dfa_reasoning?.length) && (
            <details className="group overflow-hidden rounded-lg border border-border">
              <summary className="flex cursor-pointer select-none items-center justify-between bg-card px-4 py-3 transition-colors hover:bg-muted/50">
                <span className="text-sm font-medium">
                  Evidence &amp; Analysis Trace
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="divide-y divide-border bg-card/50">
                {finding.evidence.ssa_trace &&
                  finding.evidence.ssa_trace.length > 0 && (
                    <div className="px-4 py-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        SSA Taint Trace
                      </p>
                      <ol className="space-y-1">
                        {finding.evidence.ssa_trace.map((line, i) => (
                          <li key={i} className="flex gap-2 font-mono text-xs">
                            <span className="shrink-0 text-muted-foreground">
                              {i + 1}.
                            </span>
                            <span>{line}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                {finding.evidence.dfa_reasoning &&
                  finding.evidence.dfa_reasoning.length > 0 && (
                    <div className="px-4 py-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        DFA Reasoning
                      </p>
                      <ul className="space-y-1">
                        {finding.evidence.dfa_reasoning.map((line, i) => (
                          <li key={i} className="flex gap-2 font-mono text-xs">
                            <span className="shrink-0 text-severity-critical">
                              ✗
                            </span>
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            </details>
          )}
      </main>
    </div>
  );
}
