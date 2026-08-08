import { AlertTriangle, Code2, Cpu, DollarSign, Gauge, Hash, Tag } from "lucide-react";
import type { FindingDetail } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FindingClassificationBadge } from "@/components/findings/finding-classification-badge";
import { buildImpactFormula, estimateSourceLabel, estimateSourceTone } from "@/lib/impact-methodology";
import { cn } from "@/lib/utils";
import { costCoverage, costIsStated } from "@/lib/findings/cost-state";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function evidenceEntries(value: unknown, prefix = ""): Array<{ label: string; value: string }> {
  if (value == null) return [];
  if (Array.isArray(value)) {
    return value
      .map((item, index) => ({ label: `${prefix}${index + 1}`, value: String(item) }))
      .filter((entry) => entry.value.trim().length > 0);
  }
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
      const label = prefix ? `${prefix}.${key}` : key;
      if (typeof child === "object" && child !== null && !Array.isArray(child)) {
        return evidenceEntries(child, label);
      }
      if (Array.isArray(child)) {
        return child.map((item, index) => ({
          label: `${label}.${index + 1}`,
          value: String(item),
        }));
      }
      return child == null ? [] : [{ label, value: String(child) }];
    });
  }
  return prefix ? [{ label: prefix, value: String(value) }] : [];
}

export function FindingSourceSnippet({ finding }: { finding: FindingDetail }) {
  if (!hasText(finding.code_snippet)) return null;
  const location = finding.start_line > 0
    ? `${finding.file_path}:${finding.start_line}`
    : finding.file_path;
  return (
    <Card data-testid="finding-source-snippet">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Code2 aria-hidden="true" className="h-4 w-4" />
          Source snippet
        </CardTitle>
        <p className="text-xs font-mono text-muted-foreground">{location}</p>
      </CardHeader>
      <CardContent>
        <pre className="overflow-x-auto rounded-md border bg-muted/40 p-3 text-xs leading-5">
          <code>{finding.code_snippet}</code>
        </pre>
      </CardContent>
    </Card>
  );
}

export function FindingProvenancePanel({ finding }: { finding: FindingDetail }) {
  const label = finding.label_name || finding.label_or_tag_name;
  const fields = [
    label ? { key: "Label", value: label, icon: Tag } : null,
    finding.metric_name ? { key: "Metric", value: finding.metric_name, icon: Gauge } : null,
    finding.category ? { key: "Category", value: finding.category, icon: AlertTriangle } : null,
    finding.engine_name ? {
      key: "Engine",
      value: [finding.engine_name, finding.engine_version].filter(Boolean).join(" "),
      icon: Cpu,
    } : null,
    finding.engine_commit ? { key: "Commit", value: finding.engine_commit.slice(0, 12), icon: Hash } : null,
  ].filter(Boolean) as Array<{ key: string; value: string; icon: typeof Tag }>;

  if (fields.length === 0) return null;

  return (
    <Card data-testid="finding-provenance-panel">
      <CardHeader>
        <CardTitle className="text-base">Engine provenance</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <FindingClassificationBadge
          classification={finding.classification}
          matchedGate={finding.matched_gate}
          showGate
        />
        {fields.map(({ key, value, icon: Icon }) => (
          <Badge key={key} variant="outline" className="gap-1.5 px-2 py-1">
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="text-muted-foreground">{key}:</span>
            <code className="max-w-[18rem] truncate">{value}</code>
          </Badge>
        ))}
      </CardContent>
    </Card>
  );
}

export function FindingEconomicBreakdown({ finding }: { finding: FindingDetail }) {
  const formula = buildImpactFormula(finding);
  // null = the scanner withheld the series estimate; render a dash below,
  // never a fabricated number.
  const series =
    formula.cardinality === null
      ? null
      : formula.cardinality || finding.metric_cardinality || 0;
  const monthly = finding.estimated_monthly_cost || 0;
  const coverage = costCoverage(finding);
  const statedCost = costIsStated(finding);
  const costPerThousand = statedCost && series !== null && series > 0
    ? monthly / (series / 1000)
    : null;
  return (
    <Card data-testid="finding-economic-breakdown">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <DollarSign aria-hidden="true" className="h-4 w-4" />
          Economic impact
          <Badge
            variant="outline"
            className={cn("font-mono text-[10px] uppercase tracking-wider", estimateSourceTone(finding.display_estimate_source))}
          >
            {estimateSourceLabel(finding.display_estimate_source)}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted-foreground">Estimated monthly impact</p>
          <CostEstimateValue
            formattedKnownValue={`$${monthly.toLocaleString()}`}
            coverage={coverage}
            className="block text-lg font-semibold tabular-nums"
            unavailableClassName="text-muted-foreground"
            testId="finding-economic-cost"
          />
        </div>
        <div>
          <p className="text-xs text-muted-foreground">
            {formula.isObserved ? "Observed cardinality" : "Modeled cardinality"}
          </p>
          {series !== null ? (
            <p className="text-lg font-semibold tabular-nums">{series.toLocaleString()}</p>
          ) : (
            <p className="text-lg font-semibold text-muted-foreground">—</p>
          )}
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Cost per 1k series</p>
          {costPerThousand !== null ? (
            <p className="text-lg font-semibold tabular-nums">
              ${costPerThousand.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </p>
          ) : (
            <p className="text-lg font-semibold text-muted-foreground">
              {statedCost ? "—" : finding.cost_withheld === true ? "— estimate withheld" : "— estimate unavailable"}
            </p>
          )}
        </div>
        <div className="sm:col-span-3 rounded-md border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
          {formula.text}
        </div>
        {finding.display_cost_basis && (
          <div className="sm:col-span-3 rounded-md border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
            Cardinality source:{" "}
            <span className="font-medium text-foreground">
              {finding.display_cardinality === null
                ? "—"
                : finding.display_cardinality?.toLocaleString() ?? "default"}
            </span>
            {finding.display_cardinality_source ? ` from ${finding.display_cardinality_source}` : ""}
          </div>
        )}
        {(finding.observed_cardinality || finding.observed_provider || finding.observed_window) && (
          <div className="sm:col-span-3 rounded-md border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
            Live cardinality:{" "}
            <span className="font-medium text-foreground">
              {finding.observed_cardinality?.toLocaleString() ?? "observed"}
            </span>
            {finding.observed_provider ? ` via ${finding.observed_provider}` : ""}
            {finding.observed_window ? ` over ${finding.observed_window}` : ""}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function FindingEvidencePanel({ finding }: { finding: FindingDetail }) {
  const entries = evidenceEntries(finding.evidence).slice(0, 24);
  if (entries.length === 0 && (!finding.taint_path || finding.taint_path.length === 0)) {
    return null;
  }
  return (
    <Card data-testid="finding-evidence-panel">
      <CardHeader>
        <CardTitle className="text-base">Evidence</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {finding.taint_path && finding.taint_path.length > 0 && (
          <ol className="flex flex-wrap items-center gap-1 text-xs font-mono">
            {finding.taint_path.map((hop, index) => (
              <li key={`${hop}-${index}`} className="flex items-center gap-1">
                {index > 0 && <span className="text-muted-foreground">→</span>}
                <span>{hop}</span>
              </li>
            ))}
          </ol>
        )}
        {entries.length > 0 && (
          <dl className="grid gap-2">
            {entries.map((entry) => (
              <div key={`${entry.label}:${entry.value}`} className="rounded-md border bg-muted/30 px-3 py-2">
                <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">{entry.label}</dt>
                <dd className="mt-1 break-words font-mono text-xs">{entry.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
