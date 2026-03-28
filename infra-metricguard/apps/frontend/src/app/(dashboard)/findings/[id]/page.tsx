export const dynamic = "force-dynamic";

import Link from "next/link";
import { ArrowLeft, Zap, DollarSign, GitBranch, User, Tag, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeDiff } from "@/components/dashboard/code-diff";
import { ConfidenceGauge } from "@/components/dashboard/confidence-gauge";
import { DFATerminal } from "@/components/dashboard/dfa-terminal";
import { JiraButton } from "@/components/dashboard/jira-button";
import { safeAuth } from "@/lib/auth-helper";
import { fetchFindingDetail, type FindingDetail } from "@/lib/api";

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
  scan_tier: "pro",
  category: "DYNAMIC_LABEL_VALUE",
  created_at: "2026-03-15T14:23:00Z",
  resolved_at: null,
};

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function FindingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await safeAuth();
  const { id } = await params;
  const licenseKey = await getLicenseKey();

  let finding: FindingDetail = DEMO_FINDING;
  if (licenseKey) {
    try {
      finding = await fetchFindingDetail(licenseKey, id);
    } catch { /* use demo data */ }
  }

  const severityVariant: Record<string, "critical" | "high" | "medium" | "low" | "info" | "default"> = {
    critical: "critical", high: "high", medium: "medium", low: "low", info: "info",
  };

  return (
    <div className="space-y-6">
      {/* Back nav */}
      <Link
        href="/findings"
        className="inline-flex items-center gap-1 text-sm text-[hsl(var(--muted-foreground))] transition-colors hover:text-[hsl(var(--foreground))]"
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

      {/* Metadata grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <GitBranch className="h-4 w-4" />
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
              <DollarSign className="h-4 w-4" />
              <span className="text-xs">Estimated Monthly Cost</span>
            </div>
            <p className="mt-1 text-2xl font-bold text-red-400">
              ${finding.estimated_monthly_cost.toLocaleString()}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Zap className="h-4 w-4" />
              <span className="text-xs">Metric Cardinality</span>
            </div>
            <p className="mt-1 text-2xl font-bold text-orange-400">
              {finding.metric_cardinality.toLocaleString()}
            </p>
            <p className="text-xs text-muted-foreground">unique label combinations</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <ConfidenceGauge
              confidence={finding.confidence}
              isTruePositive={finding.is_true_positive}
            />
          </CardContent>
        </Card>
      </div>

      {/* Finding metadata row */}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {finding.owner && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <User className="h-3.5 w-3.5" />
            <span className="font-mono text-blue-400">{finding.owner}</span>
          </div>
        )}
        {finding.category && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Tag className="h-3.5 w-3.5" />
            <span>{finding.category}</span>
          </div>
        )}
        {finding.scan_tier && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Shield className="h-3.5 w-3.5" />
            <span className="capitalize">{finding.scan_tier}</span>
          </div>
        )}
        {finding.fingerprint && (
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{finding.fingerprint}</code>
          </div>
        )}
      </div>

      {/* DFA Trace — Terminal View (only if trace data exists) */}
      {(() => {
        const trace = finding.dfa_trace as any;
        if (!trace || !Array.isArray(trace?.states) || trace.states.length === 0) return null;
        return (
          <DFATerminal
            trace={trace}
            engineName={finding.engine_name}
            engineVersion={finding.engine_version}
          />
        );
      })()}

      {/* Code Diff */}
      {finding.code_before?.length > 0 && finding.code_after?.length > 0 && (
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
