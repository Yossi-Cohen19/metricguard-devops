// Public preview of the Findings page — sample SARIF findings.
//
// Plan 4 Phase 2 Task 7.6 — populated-state audit harness for Spec 2 §4.2.
// This page is the single fixture-backed mount point where all six §4.2
// surfaces (a Top-of-Backlog rail, b SSA chip, c cmdk palette, d bulk action
// bar, e peek drawer trigger, f sprint capacity panel) are present in the
// DOM at once so the populated-state behaviour can be audited end-to-end.
import Link from "next/link";
import { ArrowRight, Shield } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { SHARED_TRUST_NUMBERS } from "@/lib/marketing/trust-numbers";
import { Button } from "@/components/ui/button";
import { FindingsHeader } from "@/components/findings/findings-header";
import { TopOfBacklogRail } from "@/components/findings/top-of-backlog-rail";
import { SprintCapacityPanel } from "@/components/findings/sprint-capacity-panel.client";
import { FindingsTabs } from "@/components/dashboard/findings-tabs";
import type { FindingSummary } from "@/lib/api";

export const metadata = {
  title: "MetricGuard — Findings Preview",
  description: "Sample cardinality findings with FinOps impact scores.",
  robots: { index: false, follow: false },
};

// Plan 4 Phase 2 Task 7.6 — at least one demo row is stamped TRUE_DANGER +
// non-empty ssa_sink so the §4.2(b) SSA chip mounts in the populated-state
// audit harness. Same shape /findings receives from the SaaS API.
const findings: FindingSummary[] = [
  {
    id: "dd-check-629",
    rule_id: "MG-STAT-PY-001",
    severity: "critical",
    message: "Datadog check tags unbounded pod name",
    repository: "DataDog/integrations-extras.git",
    file_path: "check.py",
    start_line: 629,
    code_snippet: "self.gauge('spark.executor.count', count, tags=['pod_name:' + pod_name])",
    confidence: 0.96,
    estimated_monthly_cost: 620,
    cost_withheld: false,
    status: "open",
    owner: "@observability",
    fingerprint: "dd-check-629-fp",
    label_name: "pod_name",
    metric_name: "spark.executor.count",
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-07-06T10:00:00Z",
    classification: "TRUE_DANGER",
    matched_gate: "ssa_validated",
    ssa_sink: "datadog.gauge tags",
    estimated_fix_minutes: 15,
    fix_effort: "SIMPLE",
  },
  {
    id: "dd-check-637",
    rule_id: "MG-STAT-PY-001",
    severity: "high",
    message: "Datadog check tags unbounded namespace",
    repository: "DataDog/integrations-extras.git",
    file_path: "check.py",
    start_line: 637,
    code_snippet: "self.gauge('spark.task.count', tasks, tags=['namespace:' + namespace])",
    confidence: 0.91,
    estimated_monthly_cost: 520,
    cost_withheld: false,
    status: "open",
    owner: "@observability",
    fingerprint: "dd-check-637-fp",
    label_name: "namespace",
    metric_name: "spark.task.count",
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-07-06T10:03:00Z",
    classification: "NEEDS_REVIEW",
    matched_gate: "signal_classifier",
    estimated_fix_minutes: 15,
    fix_effort: "SIMPLE",
  },
  {
    id: "dd-check-645",
    rule_id: "MG-STAT-PY-001",
    severity: "critical",
    message: "Datadog check tags unbounded executor ID",
    repository: "DataDog/integrations-extras.git",
    file_path: "check.py",
    start_line: 645,
    code_snippet: "self.gauge('spark.executor.jvm.heap', heap, tags=['executor_id:' + executor_id])",
    confidence: 0.98,
    estimated_monthly_cost: 740,
    cost_withheld: false,
    status: "open",
    owner: "@observability",
    fingerprint: "dd-check-645-fp",
    label_name: "executor_id",
    metric_name: "spark.executor.jvm.heap",
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-07-06T10:06:00Z",
    classification: "TRUE_DANGER",
    matched_gate: "ssa_validated",
    ssa_sink: "datadog.gauge tags",
    estimated_fix_minutes: 15,
    fix_effort: "SIMPLE",
  },
  {
    id: "f-001",
    rule_id: "MG-GO-001",
    severity: "critical",
    message: "Prometheus metric uses unbounded label 'user_id'",
    repository: "payments-ledger",
    file_path: "internal/metrics/prometheus.go",
    start_line: 42,
    end_line: 48,
    code_snippet: "httpRequestsTotal.WithLabelValues(method, status, path, userID).Inc()",
    confidence: 0.94,
    estimated_monthly_cost: 1420,
    cost_withheld: false,
    metric_cardinality: 2400000,
    status: "open",
    owner: "@platform-team",
    fingerprint: "abc123de",
    label_name: "user_id",
    metric_name: "http_requests_total",
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-03-27T10:00:00Z",
    classification: "TRUE_DANGER",
    ssa_sink: "prometheus.NewCounterVec → user_id label",
    matched_gate: "ssa_validated",
    cardinality_class: "HIGH_CARDINALITY",
    engine_confidence: "high",
    engine_name: "metricguard-dfa",
    engine_version: "1.9.1",
    taint_path: ["gin.Context.Query(\"user_id\")", "userID", "WithLabelValues(userID)"],
    evidence: {
      ssa_trace: ["gin.Context.Query(\"user_id\") reaches prometheus.CounterVec.WithLabelValues"],
      dfa_reasoning: ["No enum/switch/const guard detected in scope"],
    },
    estimated_fix_minutes: 15,
    fix_effort: "SIMPLE",
  },
  { id: "f-002", rule_id: "MG-GO-003", severity: "critical", message: "OpenTelemetry span attribute 'db.statement' contains raw SQL", repository: "telemetry-ingest", file_path: "internal/db/tracing.go", confidence: 0.89, estimated_monthly_cost: 890, cost_withheld: false, status: "open", owner: "@data-eng", fingerprint: "def456gh", category: "UNBOUNDED_TAG", classification: "NEEDS_REVIEW", matched_gate: "signal_classifier", created_at: "2026-03-27T09:30:00Z", estimated_fix_minutes: 30, fix_effort: "MODERATE" },
  { id: "f-003", rule_id: "MG-GO-002", severity: "high", message: "Metric registered but never observed", repository: "payments-ledger", file_path: "internal/metrics/payment.go", confidence: 0.91, estimated_monthly_cost: 340, cost_withheld: false, status: "open", owner: "@platform-team", fingerprint: "ijk789lm", category: "UNUSED_METRIC", classification: "NEEDS_REVIEW", matched_gate: "signal_classifier", created_at: "2026-03-26T14:00:00Z", estimated_fix_minutes: 5, fix_effort: "TRIVIAL" },
  { id: "f-004", rule_id: "MG-TS-005", severity: "high", message: "Dynamic label in prom-client counter", repository: "edge-router", file_path: "src/metrics.ts", confidence: 0.88, estimated_monthly_cost: 720, cost_withheld: false, status: "open", owner: "@backend", fingerprint: "nop012qr", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-26T11:00:00Z", estimated_fix_minutes: 60, fix_effort: "MODERATE" },
  { id: "f-005", rule_id: "MG-PY-001", severity: "medium", message: "CloudWatch EMF dimension uses request ID", repository: "identity-api", file_path: "metrics/cw.py", confidence: 0.82, estimated_monthly_cost: 220, cost_withheld: false, status: "open", owner: "@backend", fingerprint: "stu345vw", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-25T16:00:00Z", estimated_fix_minutes: 15, fix_effort: "SIMPLE" },
  { id: "f-006", rule_id: "MG-GO-001", severity: "medium", message: "gRPC metadata used as metric label", repository: "order-service", file_path: "internal/metrics.go", confidence: 0.76, estimated_monthly_cost: 190, cost_withheld: false, status: "open", owner: "@backend", fingerprint: "xyz678ab", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-25T10:00:00Z", estimated_fix_minutes: 45, fix_effort: "MODERATE" },
  { id: "f-007", rule_id: "MG-GO-001", severity: "critical", message: "Unbounded user_email in Datadog tag", repository: "telemetry-ingest", file_path: "metrics/dd.go", confidence: 0.96, estimated_monthly_cost: 1100, cost_withheld: false, status: "suppressed", owner: "@data-eng", fingerprint: "cde901fg", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-24T09:00:00Z", estimated_fix_minutes: 20, fix_effort: "SIMPLE" },
  { id: "f-008", rule_id: "MG-YAML-003", severity: "low", message: "Grafana dashboard panel with unused metric", repository: "infra-configs", file_path: "dashboards/api.json", confidence: 0.95, estimated_monthly_cost: 30, cost_withheld: false, status: "resolved", owner: "@devops", fingerprint: "hij234kl", category: "UNUSED_METRIC", created_at: "2026-03-23T14:00:00Z", estimated_fix_minutes: 10, fix_effort: "TRIVIAL" },
];

export default function PreviewFindingsPage() {
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-amber-800 dark:text-warning">
            <Shield aria-hidden="true" className="h-4 w-4" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-slate-700 dark:text-muted-foreground">· sample findings — sign up to scan your own repos.</span>
          </div>
          <Button asChild size="sm" className="gap-2">
            <Link href="/sign-up">
              Get started
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        {/*
          §4.2 surface mount order (Plan 4 Phase 2 Task 7.6):
            FindingsHeader → TopOfBacklogRail (a) →
            { SprintCapacityPanel (f) | FindingsTabs ⊃ EnhancedFindingsTable
              ⊃ FindingsFilterPalette (c) + finding-row-peek-trigger (e) +
              finding-row-ssa-chip (b) + findings-bulk-action-bar slot (d) }.

          Sprint capacity panel is mounted standalone (rather than inside the
          "Sprint Plan" tab) so the populated audit harness can assert its
          presence on the default tab. Demo selection counters stay at 0; the
          panel still hydrates (capacity input, density bar) without driving
          any localStorage write.
        */}
        <FindingsHeader findings={findings} />
        <TopOfBacklogRail findings={findings} />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_auto]">
          <FindingsTabs data={findings} />
          <SprintCapacityPanel
            selectedCount={0}
            selectedMinutes={0}
            selectedMonthlyCost={0}
            selectedIds={new Set<string>()}
            /* onCreateJiraEpic intentionally omitted — this is a Server
               Component (it exports `metadata`), and passing an inline arrow
               to a Client Component child trips the Next 15 SC→CC restriction
               with digest 3283874558. The panel's prop is optional; the
               "Create Jira Epic" button becomes a no-op in preview. */
          />
        </div>

        <Card className="border-primary/20 bg-primary/[0.02]">
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <h2 className="text-2xl font-bold tracking-tight">Find your own cardinality bombs</h2>
            <p className="max-w-xl text-sm text-slate-700 dark:text-muted-foreground">
              Run <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:text-muted-foreground">metricguard scan . --upload</code>{" "}
              and findings populate here in seconds. {SHARED_TRUST_NUMBERS.languages} languages,{" "}
              {SHARED_TRUST_NUMBERS.ssaEngines} SSA engines, {SHARED_TRUST_NUMBERS.rulesCount} rules.
            </p>
            <Button asChild size="lg" className="gap-2">
              <Link href="/sign-up">
                Get started
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
