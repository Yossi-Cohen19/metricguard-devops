import { notFound } from "next/navigation";

import { EnhancedFindingsTable } from "@/components/dashboard/enhanced-findings-table";
import { OverviewExecutiveBrief } from "@/components/dashboard/overview-executive-brief";
import { Badge } from "@/components/ui/badge";
import type { FindingSummary, FinOpsOverview } from "@/lib/api";
import { estimateSourceTone, type EstimateSource } from "@/lib/impact-methodology";
import { cn } from "@/lib/utils";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

const baseFinding = {
  severity: "critical",
  repository: "payments-ledger",
  file_path: "internal/metrics/prometheus.go",
  start_line: 42,
  end_line: 48,
  code_snippet: "httpRequestsTotal.WithLabelValues(method, status, path, userID).Inc()",
  confidence: 0.94,
  status: "open",
  owner: "@platform-team",
  category: "DYNAMIC_LABEL_VALUE",
  created_at: "2026-07-06T10:00:00Z",
  classification: "TRUE_DANGER",
  matched_gate: "ssa_validated",
  ssa_sink: "prometheus.CounterVec.WithLabelValues",
  engine_name: "metricguard-dfa",
  engine_version: "1.9.1",
  estimated_fix_minutes: 15,
  fix_effort: "SIMPLE",
} satisfies Partial<FindingSummary>;

function finding(
  id: string,
  source: EstimateSource,
  monthly: number,
  cardinality: number,
  cardinalitySource: string,
): FindingSummary {
  const labelBySource: Record<EstimateSource, string> = {
    default: "Default estimate",
    customized: "Customized",
    observed: "Observed",
    withheld: "Withheld",
  };
  return {
    ...baseFinding,
    id,
    rule_id: source === "observed" ? "MG-GO-LCFL-001" : "MG-GO-001",
    message:
      source === "observed"
        ? "Prometheus metric uses live-observed user_id cardinality"
        : "Prometheus metric uses unbounded label 'user_id'",
    fingerprint: `${id}-fingerprint`,
    label_name: "user_id",
    metric_name: "http_requests_total",
    estimated_monthly_cost: monthly,
    cost_withheld: false,
    metric_cardinality: cardinality,
    assumed_cardinality: cardinality,
    impact_cardinality_archetype: "user_id",
    impact_unit_price_usd: 0.0065,
    impact_platform: "prometheus",
    impact_pricing_model: "per_series",
    display_estimate_source: source,
    display_cardinality: cardinality,
    display_cardinality_source: cardinalitySource,
    display_source_label: labelBySource[source],
    display_cost_basis:
      source === "observed"
        ? "Live telemetry overrides profile and defaults."
        : source === "customized"
          ? "Derived from the organisation scale profile."
          : "MetricGuard mid-market default from the scan payload.",
    observed_cardinality: source === "observed" ? cardinality : undefined,
    observed_provider: source === "observed" ? "prometheus" : undefined,
    observed_window: source === "observed" ? "24h" : undefined,
  };
}

const defaultFinding = finding("default-estimate", "default", 650, 100_000, "user_id archetype default");
const customizedFinding = finding("customized-estimate", "customized", 3_250, 500_000, "registered_users");
const customizedRouteFinding = finding("customized-route", "customized", 780, 120_000, "url_path override");

const defaultFindings = [defaultFinding];
const customizedFindings = [customizedFinding, customizedRouteFinding];

const observedFinding = finding(
  "observed-estimate",
  "observed",
  4_550,
  700_000,
  "live telemetry via prometheus over 24h",
);

const mixedFindings = [
  ...defaultFindings,
  ...customizedFindings,
  observedFinding,
];
const evidenceBadgeFindings = [defaultFinding, customizedFinding, observedFinding];

function overviewFor(findings: FindingSummary[]): FinOpsOverview {
  const total = findings.reduce((sum, row) => sum + row.estimated_monthly_cost, 0);
  return {
    total_estimated_cost: total,
    potential_savings: total,
    resolved_savings: 18_400,
    open_findings_count: findings.length,
    open_cost_withheld_count: 0,
    open_cost_unknown_count: 0,
    resolved_findings_count: 12,
    suppressed_count: 1,
    total_scans: 86,
    team_count: 4,
    policy_pass_rate: 0.91,
    baseline_coverage: 0.84,
  };
}

function StateBadge({ source }: { source: EstimateSource }) {
  const label: Record<EstimateSource, string> = {
    default: "Default estimate",
    customized: "Customized",
    observed: "Observed",
    withheld: "Withheld",
  };
  return (
    <Badge
      variant="outline"
      className={cn("font-mono text-[10px] uppercase tracking-wider", estimateSourceTone(source))}
    >
      {label[source]}
    </Badge>
  );
}

export default function DevtestScaleProfilePage() {
  if (!isDevtestAccessible()) notFound();

  return (
    <main className="min-h-screen space-y-8 bg-background p-6 text-foreground">
      <header className="max-w-4xl">
        <h1 className="text-2xl font-bold tracking-tight">Scale profile estimate states</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Gated fixture page for screenshot review of default, customized, and observed estimate labels.
        </p>
      </header>

      <section className="space-y-3" data-testid="scale-profile-state-key">
        <div className="flex flex-wrap gap-2">
          <StateBadge source="default" />
          <StateBadge source="customized" />
          <StateBadge source="observed" />
        </div>
      </section>

      <section className="space-y-3" data-testid="overview-default">
        <h2 className="text-lg font-semibold">Overview with defaults</h2>
        <OverviewExecutiveBrief overview={overviewFor(defaultFindings)} findings={defaultFindings} />
      </section>

      <section className="space-y-3" data-testid="overview-customized">
        <h2 className="text-lg font-semibold">Overview customized to org profile</h2>
        <OverviewExecutiveBrief overview={overviewFor(customizedFindings)} findings={customizedFindings} />
      </section>

      <section className="space-y-3" data-testid="findings-all-estimate-sources">
        <h2 className="text-lg font-semibold">Findings with all estimate source badges</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {evidenceBadgeFindings.map((row) => (
            <div key={row.id} className="rounded-lg border border-border/80 bg-card/70 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {row.id}
              </p>
              <div className="mt-2 flex items-center justify-between gap-3">
                <StateBadge source={row.display_estimate_source ?? "default"} />
                <span className="font-mono text-sm text-severity-critical">
                  ${row.estimated_monthly_cost.toLocaleString("en-US")}/mo
                </span>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {row.display_cardinality?.toLocaleString("en-US")} series · {row.display_cardinality_source}
              </p>
            </div>
          ))}
        </div>
        <EnhancedFindingsTable data={mixedFindings} />
      </section>
    </main>
  );
}
