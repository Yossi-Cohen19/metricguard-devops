export const dynamic = "force-dynamic";

import Link from "next/link";
import { ArrowLeft, Zap, DollarSign, GitBranch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CodeDiff } from "@/components/dashboard/code-diff";
import { ConfidenceGauge } from "@/components/dashboard/confidence-gauge";
import { DFATerminal } from "@/components/dashboard/dfa-terminal";
import { JiraButton } from "@/components/dashboard/jira-button";

// Demo finding — replaced by GET /api/v1/findings/{id} via server-side fetch
const finding = {
  id: "f-003",
  rule_id: "high-cardinality-metric",
  severity: "Critical",
  message:
    "Prometheus metric 'http_requests_total' uses unbounded label 'user_id' creating infinite cardinality. This label will cause memory exhaustion in Prometheus/Thanos and excessive costs in Grafana Cloud or Datadog.",
  repository: "billing-service",
  file_path: "internal/metrics/prometheus.go",
  start_line: 42,
  end_line: 48,
  confidence: 0.94,
  is_true_positive: null as boolean | null,
  engine_name: "metricguard-v3",
  engine_version: "3.2.1",
  estimated_monthly_cost: 1420,
  metric_cardinality: 2_400_000,
  status: "open",
  jira_issue_key: "",
  remediation_hint:
    "Replace the high-cardinality 'user_id' label with a bounded bucket label. Use a hash-based approach or remove the label entirely if per-user tracking is not required at the metric level.",
  code_before: `var httpRequestsTotal = prometheus.NewCounterVec(
    prometheus.CounterOpts{
        Name: "http_requests_total",
        Help: "Total HTTP requests",
    },
    []string{"method", "status", "path", "user_id"},
)`,
  code_after: `var httpRequestsTotal = prometheus.NewCounterVec(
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
)`,
  dfa_trace: {
    states: ["S0:MetricInit", "S1:LabelDef", "S2:CardinalityCheck", "S3:ALERT"],
    transitions: [
      { from: "S0", to: "S1", trigger: "NewCounterVec call" },
      { from: "S1", to: "S2", trigger: "label 'user_id' detected" },
      { from: "S2", to: "S3", trigger: "unbounded cardinality > 100k threshold" },
    ],
  },
  created_at: "2026-03-15T14:23:00Z",
};

export default async function FindingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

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
            <Badge variant={finding.severity.toLowerCase() as any}>{finding.severity}</Badge>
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

      {/* DFA Trace — Terminal View */}
      <DFATerminal
        trace={finding.dfa_trace}
        engineName={finding.engine_name}
        engineVersion={finding.engine_version}
      />

      {/* Code Diff */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Remediation</CardTitle>
          <p className="text-sm text-muted-foreground">{finding.remediation_hint}</p>
        </CardHeader>
        <CardContent>
          <CodeDiff
            codeBefore={finding.code_before}
            codeAfter={finding.code_after}
            filePath={finding.file_path}
            startLine={finding.start_line}
          />
        </CardContent>
      </Card>
    </div>
  );
}
