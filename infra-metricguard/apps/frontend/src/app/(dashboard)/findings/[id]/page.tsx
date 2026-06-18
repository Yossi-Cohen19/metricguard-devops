export const dynamic = "force-dynamic";

import Link from "next/link";
import { ArrowLeft, Zap, DollarSign, GitBranch, User, Tag, Shield, AlertTriangle, ChevronDown, Layers, Clock, Hash } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
// Audit batch rank=17 — was a direct import. The dynamic wrapper defers
// the react-syntax-highlighter + Prism bundle (~85 KB gzip) until the
// component actually mounts, instead of including it in the initial
// /findings/[id] chunk. Findings with no code_before/code_after never
// mount it (gated below around line 470), so they never fetch the chunk.
import { CodeDiff } from "./code-diff-dynamic.client";
import { ConfidenceGauge } from "@/components/dashboard/confidence-gauge";
import { DFATerminal } from "@/components/dashboard/dfa-terminal";
import { FindingTaintTrace } from "@/components/findings/finding-taint-trace.client";
import { JiraButton } from "@/components/dashboard/jira-button";
import { safeAuth } from "@/lib/auth-helper";
import { fetchFindingDetail, type FindingDetail } from "@/lib/api";

// Static example payload used ONLY when neither auth nor a license key is
// available (development mode without Clerk + no DB row). Authenticated
// dashboard sessions render an explicit error state instead of silently
// substituting demo data.
const DEMO_FINDING: FindingDetail = {
  id: "f-003",
  report_id: "r-001",
  org_id: "org-demo",
  rule_id: "MG-GO-001",
  severity: "critical",
  message:
    "Prometheus metric 'http_requests_total' uses unbounded label 'user_id' creating infinite cardinality. This label will cause memory exhaustion in Prometheus/Thanos and excessive costs in Grafana Cloud or Datadog.",
  repository: "billing-service",
  file_path: "internal/metrics/prometheus.go",
  start_line: 42,
  end_line: 48,
  confidence: 0.94,
  is_true_positive: null,
  engine_name: "metricguard-dfa",
  engine_version: "1.0.0",
  estimated_monthly_cost: 1420,
  metric_cardinality: 2_400_000,
  status: "open",
  jira_issue_key: "",
  remediation_hint:
    "Replace the high-cardinality 'user_id' label with a bounded bucket label. Use a hash-based approach or remove the label entirely if per-user tracking is not required at the metric level.",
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
  dfa_trace: {
    states: ["S0:MetricInit", "S1:LabelDef", "S2:CardinalityCheck", "S3:ALERT"],
    transitions: [
      { from: "S0", to: "S1", trigger: "NewCounterVec call" },
      { from: "S1", to: "S2", trigger: "label 'user_id' detected" },
      { from: "S2", to: "S3", trigger: "unbounded cardinality > 100k threshold" },
    ],
  },
  fingerprint: "a1b2c3d4e5f6g7h8",
  owner: "@platform-team",
  label_name: "user_id",
  metric_name: "http_requests_total",
  scan_tier: "enterprise",
  category: "DYNAMIC_LABEL_VALUE",
  created_at: "2026-03-15T14:23:00Z",
  resolved_at: null,
  // R904 enrichment
  scan_id: "mgs_ae2f58ba54f231",
  confidence_score: 0.94,
  fix_priority_score: 92,
  fix_effort: "SIMPLE",
  estimated_fix_minutes: 15,
  false_positive_risk: "low",
  cluster_size: 1,
  cardinality_archetype: "user_id_like",
  why_risky: "The label 'user_id' binds every unique user identifier directly into a Prometheus time series, causing the cardinality of 'http_requests_total' to grow linearly with your user base. At 2.4 M combinations this metric will exhaust Prometheus/Thanos memory and generate significant overages in cloud-hosted observability platforms.",
  evidence: {
    ssa_trace: [
      "source: gin.Context.Query(\"user_id\") — untrusted HTTP query param",
      "propagated via: labelVals := map[string]string{\"user_id\": userID}",
      "sink: prometheus.CounterVec.With(labelVals).Inc()",
    ],
    dfa_reasoning: [
      "Variable 'user_id' not in _KNOWN_BOUNDED_NAMES",
      "No enum/switch/const guard detected in scope",
      "Cardinality estimate > 100 k threshold (DFA state: S3:ALERT)",
    ],
    archetype_rationale: "Matches 'user_id_like' archetype: suffix _id + HTTP context source",
  },
  label_or_tag_name: "user_id",
};

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function FindingDetailPage(props: {
  params: Promise<{ id: string }>;
}) {
  try {
    return await renderFindingDetailPage(props);
  } catch {
    // Last-resort fallback: any unexpected server-render failure (e.g.
    // CodeDiff/DFATerminal throws on malformed payload) degrades to a
    // navigable error card instead of tripping (dashboard)/error.tsx.
    return (
      <div className="space-y-6">
        <Link
          href="/findings"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Findings
        </Link>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertTriangle className="h-8 w-8 text-warning" aria-hidden="true" />
            <h1 className="text-lg font-semibold">Could not render finding</h1>
            <p className="max-w-md text-sm text-muted-foreground">
              The finding payload was loaded but could not be rendered.
              Please refresh, or return to the Findings list.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
}

async function renderFindingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { orgId } = await safeAuth();
  const { id } = await params;
  const licenseKey = await getLicenseKey();

  // Local-dev fall-through: no Clerk + no license key → render the demo
  // payload so the page renders in isolation. Authenticated sessions
  // (real orgId) MUST render an explicit error state when the API call
  // fails — silently substituting demo numbers attributed to the user's
  // own org is misleading and has triggered support tickets in the past.
  const isDevFallback = !licenseKey && (!orgId || orgId === "org_local_dev");

  let finding: FindingDetail;
  let loadError: string | null = null;

  if (isDevFallback) {
    finding = DEMO_FINDING;
  } else if (!licenseKey) {
    finding = DEMO_FINDING;
    loadError = "Your organisation does not have a license key yet. Visit Settings to provision one, or contact support@metricguard.io.";
  } else {
    try {
      finding = await fetchFindingDetail(licenseKey, id);
    } catch (err) {
      finding = DEMO_FINDING;
      loadError = err instanceof Error
        ? `Failed to load finding: ${err.message}. Please refresh or contact support@metricguard.io.`
        : "Failed to load finding. Please refresh or contact support@metricguard.io.";
    }
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        <Link
          href="/findings"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Findings
        </Link>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <AlertTriangle className="h-8 w-8 text-warning" aria-hidden="true" />
            <h1 className="text-lg font-semibold">Could not load finding</h1>
            <p className="max-w-md text-sm text-muted-foreground">{loadError}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const severityVariant: Record<string, "critical" | "high" | "medium" | "low" | "info" | "default"> = {
    critical: "critical", high: "high", medium: "medium", low: "low", info: "info",
  };

  return (
    <div className="space-y-6">
      {/* Back nav */}
      <Link
        href="/findings"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Findings
      </Link>

      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold font-mono">{finding.rule_id}</h1>
            <Badge variant={severityVariant[finding.severity] || "default"}>{finding.severity}</Badge>
            {finding.status === "suppressed" && <Badge variant="secondary">Suppressed</Badge>}
            {finding.status === "resolved" && <Badge variant="success">Resolved</Badge>}
          </div>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            {finding.message}
          </p>
        </div>
        <JiraButton findingId={finding.id} existingKey={finding.jira_issue_key} />
      </div>

      {/* Why this is risky — narrative card */}
      {finding.why_risky && (
        <Card className="border-severity-critical/20 bg-severity-critical/5">
          <CardContent className="pt-5 pb-4">
            <div className="flex items-start gap-3">
              <AlertTriangle aria-hidden="true" className="h-4 w-4 mt-0.5 shrink-0 text-severity-critical" />
              <p className="text-sm leading-relaxed">{finding.why_risky}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Metadata grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <GitBranch aria-hidden="true" className="h-4 w-4" />
              <span className="text-xs">Repository</span>
            </div>
            <p className="mt-1 font-medium">{finding.repository}</p>
            <p className="text-xs font-mono text-muted-foreground">
              {finding.file_path}:{finding.start_line}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <DollarSign aria-hidden="true" className="h-4 w-4" />
              <span className="text-xs">Estimated Monthly Cost</span>
            </div>
            <p className="mt-1 text-2xl font-bold text-severity-critical tabular-nums">
              ${finding.estimated_monthly_cost.toLocaleString()}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Zap aria-hidden="true" className="h-4 w-4" />
              <span className="text-xs">Metric Cardinality</span>
            </div>
            <p className="mt-1 text-2xl font-bold text-severity-high tabular-nums">
              {finding.metric_cardinality.toLocaleString()}
            </p>
            <p className="text-xs text-muted-foreground">unique label combinations</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <ConfidenceGauge
              confidence={finding.confidence_score ?? finding.confidence}
              isTruePositive={finding.is_true_positive}
            />
          </CardContent>
        </Card>
      </div>

      {/* R904 metadata row */}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {finding.owner && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <User aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="font-mono text-primary">{finding.owner}</span>
          </div>
        )}
        {finding.cardinality_archetype && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Tag aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="font-mono text-xs bg-muted px-1.5 py-0.5 rounded">{finding.cardinality_archetype}</span>
          </div>
        )}
        {finding.fix_effort && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="text-xs">{finding.fix_effort}{finding.estimated_fix_minutes ? ` (~${finding.estimated_fix_minutes}m)` : ""}</span>
          </div>
        )}
        {finding.false_positive_risk && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Shield aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="text-xs">FP risk: <span className={
              finding.false_positive_risk === "low" ? "text-severity-resolved" :
              finding.false_positive_risk === "medium" ? "text-severity-medium" :
              "text-severity-critical"
            }>{finding.false_positive_risk}</span></span>
          </div>
        )}
        {finding.cluster_size && finding.cluster_size > 1 && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Layers aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="text-xs">{finding.cluster_size} related findings</span>
          </div>
        )}
        {finding.scan_id && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Hash aria-hidden="true" className="h-3.5 w-3.5" />
            <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{finding.scan_id}</code>
          </div>
        )}
        {finding.fix_priority_score != null && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <span className="text-xs">Priority score:</span>
            <span className={`text-xs font-bold ${finding.fix_priority_score >= 80 ? "text-severity-critical" : finding.fix_priority_score >= 50 ? "text-severity-medium" : "text-severity-low"}`}>
              {finding.fix_priority_score}
            </span>
          </div>
        )}
        {finding.category && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Tag aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="text-xs">{finding.category}</span>
          </div>
        )}
        {finding.fingerprint && (
          <code className="text-xs bg-muted px-1.5 py-0.5 rounded text-muted-foreground">{finding.fingerprint.slice(0, 12)}</code>
        )}
      </div>

      {/* D2.4: Sprint-12 classification + evidence chips. Each renders only when
          the scanner emitted a value — never fabricated when absent. */}
      {(finding.classification || finding.matched_gate || finding.ssa_sink ||
        finding.api_hint || finding.cardinality_class || finding.engine_confidence ||
        (finding.taint_path && finding.taint_path.length > 0)) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {finding.classification && (
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              Classification: <span className="font-medium text-foreground">{finding.classification}</span>
            </span>
          )}
          {finding.matched_gate && (
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              Gate: <code className="text-foreground">{finding.matched_gate}</code>
            </span>
          )}
          {finding.cardinality_class && (
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              Cardinality: <span className="font-medium text-foreground">{finding.cardinality_class}</span>
            </span>
          )}
          {finding.engine_confidence && (
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              Engine confidence: <span className="font-medium text-foreground">{finding.engine_confidence}</span>
            </span>
          )}
          {finding.api_hint && (
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              API hint: <code className="text-foreground">{finding.api_hint}</code>
            </span>
          )}
          {finding.ssa_sink && (
            <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              Sink: <code className="text-foreground">{finding.ssa_sink}</code>
            </span>
          )}
        </div>
      )}

      {/* D2.4: inter-procedural taint path (compact ordered hops) */}
      {finding.taint_path && finding.taint_path.length > 0 && (
        <div className="rounded-lg border border-border bg-card/50 px-4 py-3">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Taint Path</p>
          <ol className="flex flex-wrap items-center gap-1 text-xs font-mono">
            {finding.taint_path.map((hop, i) => (
              <li key={i} className="flex items-center gap-1">
                {i > 0 && <span className="text-muted-foreground">→</span>}
                <span>{hop}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* D4: animated source → 5-layer → sink taint trace (real reading). */}
      <FindingTaintTrace finding={finding} />

      {/* Evidence accordion — SSA trace + DFA reasoning */}
      {finding.evidence && (finding.evidence.ssa_trace?.length || finding.evidence.dfa_reasoning?.length || finding.evidence.archetype_rationale) && (
        <details className="group rounded-lg border border-border overflow-hidden">
          <summary className="flex items-center justify-between px-4 py-3 cursor-pointer select-none bg-card hover:bg-muted/50 transition-colors">
            <span className="text-sm font-medium">Evidence &amp; Analysis Trace</span>
            <ChevronDown aria-hidden="true" className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="divide-y divide-border bg-card/50">
            {finding.evidence.ssa_trace && finding.evidence.ssa_trace.length > 0 && (
              <div className="px-4 py-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">SSA Taint Trace</p>
                <ol className="space-y-1">
                  {finding.evidence.ssa_trace.map((line, i) => (
                    <li key={i} className="flex gap-2 text-xs font-mono">
                      <span className="shrink-0 text-muted-foreground">{i + 1}.</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {finding.evidence.dfa_reasoning && finding.evidence.dfa_reasoning.length > 0 && (
              <div className="px-4 py-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">DFA Reasoning</p>
                <ul className="space-y-1">
                  {finding.evidence.dfa_reasoning.map((line, i) => (
                    <li key={i} className="text-xs font-mono flex gap-2">
                      <span className="text-severity-critical shrink-0">✗</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {finding.evidence.archetype_rationale && (
              <div className="px-4 py-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">Archetype</p>
                <p className="text-xs font-mono">{finding.evidence.archetype_rationale}</p>
              </div>
            )}
          </div>
        </details>
      )}

      {/* DFA Trace — Terminal View (only if trace data exists, no evidence accordion) */}
      {!finding.evidence && (() => {
        const trace = finding.dfa_trace;
        if (!trace || !Array.isArray(trace.states) || trace.states.length === 0) return null;
        return (
          <DFATerminal
            trace={trace}
            engineName={finding.engine_name}
            engineVersion={finding.engine_version}
          />
        );
      })()}

      {/* Code Diff. rank=86: guard with Array.isArray so a Go null
          (or a parser regression returning a non-array) doesn't crash
          the page on `.length` of null. */}
      {Array.isArray(finding.code_before) && finding.code_before.length > 0
        && Array.isArray(finding.code_after) && finding.code_after.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Remediation</CardTitle>
            <p className="text-sm text-muted-foreground">{finding.remediation_hint}</p>
          </CardHeader>
          <CardContent>
            <CodeDiff
              codeBefore={finding.code_before.join("\n")}
              codeAfter={finding.code_after.join("\n")}
              filePath={finding.file_path}
              startLine={finding.start_line}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
