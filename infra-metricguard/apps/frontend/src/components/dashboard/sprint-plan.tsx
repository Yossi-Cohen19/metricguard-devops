"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { SprintCapacityPanel } from "@/components/findings/sprint-capacity-panel.client";
import type { FindingSummary } from "@/lib/api";
import { buildFindingIssues, type FindingIssueSummary } from "@/lib/findings/issue-groups";
import {
  JIRA_EPIC_FINDING_IDS_MAX_PER_REQUEST,
  WAF_REQUEST_BODY_SAFE_MAX_BYTES,
  jsonBodyByteLength,
} from "@/lib/waf-envelope";
import { costCoverage, summarizeCostCoverage } from "@/lib/findings/cost-state";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";

interface Props {
  findings: FindingSummary[];
}

const EFFORT_ORDER = ["TRIVIAL", "SIMPLE", "MODERATE", "COMPLEX"];

const effortMeta: Record<
  string,
  { label: string; color: string; badgeVariant: "low" | "info" | "medium" | "high" }
> = {
  TRIVIAL: { label: "Trivial", color: "text-severity-resolved", badgeVariant: "low" },
  SIMPLE: { label: "Simple", color: "text-severity-low", badgeVariant: "low" },
  MODERATE: { label: "Moderate", color: "text-severity-medium", badgeVariant: "medium" },
  COMPLEX: { label: "Complex", color: "text-severity-critical", badgeVariant: "high" },
};

export function SprintPlan({ findings }: Props) {
  const open = useMemo(() => findings.filter((f) => f.status === "open"), [findings]);
  const openIssues = useMemo(() => buildFindingIssues(open), [open]);

  const bucketed = useMemo(
    () =>
      EFFORT_ORDER.reduce<Record<string, FindingIssueSummary[]>>((acc, effort) => {
        acc[effort] = openIssues.filter((f) => f.fix_effort === effort);
        return acc;
      }, {}),
    [openIssues],
  );
  const unknown = useMemo(() => openIssues.filter((f) => !f.fix_effort), [openIssues]);

  const totalCostCoverage = useMemo(() => summarizeCostCoverage(open), [open]);
  const totalMinutes = useMemo(
    () => openIssues.reduce((s, f) => s + (f.estimated_fix_minutes ?? 0), 0),
    [openIssues],
  );

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const toggle = useCallback((ids: string[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, []);

  const selectedIssues = useMemo(
    () => openIssues.filter((issue) => issue.issue_finding_ids.some((id) => selectedIds.has(id))),
    [openIssues, selectedIds],
  );
  const summary = useMemo(() => ({
    count: selectedIssues.length,
    costCoverage: summarizeCostCoverage(selectedIssues.flatMap((issue) => issue.issue_lines)),
    minutes: selectedIssues.reduce((sum, issue) => sum + (issue.estimated_fix_minutes ?? 0), 0),
  }), [selectedIssues]);

  const handleCreateJiraEpic = useCallback(
    async (ids: Set<string>) => {
      if (submitting || ids.size === 0) return;
      const findingIds = Array.from(ids);
      if (findingIds.length > JIRA_EPIC_FINDING_IDS_MAX_PER_REQUEST) {
        toast.error(`Jira epic creation supports up to ${JIRA_EPIC_FINDING_IDS_MAX_PER_REQUEST} line rows at a time`);
        return;
      }
      const body = { finding_ids: findingIds };
      if (jsonBodyByteLength(body) > WAF_REQUEST_BODY_SAFE_MAX_BYTES) {
        toast.error("Selected line rows exceed the safe request envelope for Jira epic creation");
        return;
      }
      setSubmitting(true);
      try {
        const res = await fetch("/api/proxy/findings/jira/epic", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.ok) {
          toast.success(`Created Jira epic with ${ids.size} line row${ids.size !== 1 ? "s" : ""}`);
        } else {
          toast.error(`Failed to create Jira epic (HTTP ${res.status})`);
        }
      } catch {
        toast.error("Failed to reach API");
      } finally {
        setSubmitting(false);
      }
    },
    [submitting],
  );

  if (openIssues.length === 0) {
    return (
      <p className="text-center text-sm text-muted-foreground py-12">
        No open issues to plan.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        {/* Summary strip (unchanged from v0) */}
        <div className="flex flex-wrap gap-4 rounded-xl border border-border bg-card/50 px-5 py-4 text-sm">
          <div>
            <p className="text-xs text-muted-foreground uppercase tracking-wider">Open issues</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5">{openIssues.length}</p>
          </div>
          <div className="border-l border-border pl-4">
            <p className="text-xs text-muted-foreground uppercase tracking-wider">Total savings</p>
            <CostEstimateValue
              formattedKnownValue={`$${totalCostCoverage.knownTotal.toLocaleString()}/mo`}
              coverage={totalCostCoverage}
              className="mt-0.5 block text-2xl font-bold tabular-nums text-severity-critical"
              unavailableClassName="text-muted-foreground"
            />
          </div>
          {totalMinutes > 0 && (
            <div className="border-l border-border pl-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Est. fix time</p>
              <p className="text-2xl font-bold tabular-nums mt-0.5">
                {totalMinutes >= 60
                  ? `${Math.round(totalMinutes / 60)}h ${totalMinutes % 60}m`
                  : `${totalMinutes}m`}
              </p>
            </div>
          )}
        </div>

        {[...EFFORT_ORDER, "_unknown"].map((effort) => {
          const bucket = effort === "_unknown" ? unknown : bucketed[effort];
          if (!bucket || bucket.length === 0) return null;

          const meta =
            effortMeta[effort] ??
            { label: "Unknown effort", color: "text-muted-foreground", badgeVariant: "info" as const };
          const bucketCoverage = summarizeCostCoverage(bucket.flatMap((issue) => issue.issue_lines));
          const bucketMinutes = bucket.reduce((s, f) => s + (f.estimated_fix_minutes ?? 0), 0);

          return (
            <div key={effort}>
              <div className="flex items-center gap-3 mb-3">
                <h3 className={`text-sm font-semibold ${meta.color}`}>{meta.label}</h3>
                <span className="text-xs text-muted-foreground">
                  {bucket.length} issue{bucket.length !== 1 ? "s" : ""}
                </span>
                <CostEstimateValue
                  formattedKnownValue={`$${bucketCoverage.knownTotal.toLocaleString()}/mo savings`}
                  coverage={bucketCoverage}
                  className="ml-auto text-xs font-medium text-severity-critical"
                  unavailableClassName="text-muted-foreground"
                />
                {bucketMinutes > 0 && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Clock aria-hidden="true" className="h-3 w-3" />
                    ~{bucketMinutes >= 60 ? `${Math.round(bucketMinutes / 60)}h` : `${bucketMinutes}m`}
                  </span>
                )}
              </div>
              <div className="space-y-2">
                {bucket.map((f) => {
                  const checked = f.issue_finding_ids.every((id) => selectedIds.has(id));
                  return (
                    <div
                      key={f.id}
                      data-testid={`sprint-row-${f.id}`}
                      className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/50 px-4 py-3 transition-colors hover:bg-accent/30"
                    >
                      <Checkbox
                        aria-label={`Add to sprint: ${f.rule_id} in ${f.repository}`}
                        checked={checked}
                        onCheckedChange={() => toggle(f.issue_finding_ids)}
                      />
                      <Link
                        href={`/findings/${f.id}`}
                        className="flex flex-1 min-w-0 items-center gap-3 group"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <code className="text-xs font-mono">{f.rule_id}</code>
                            <Badge
                              variant={f.severity as "critical" | "high" | "medium" | "low" | "info"}
                              className="text-[10px] py-0"
                            >
                              {f.severity}
                            </Badge>
                            {f.estimated_fix_minutes && (
                              <span className="text-[10px] text-muted-foreground">
                                ~{f.estimated_fix_minutes}m
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground truncate mt-0.5">
                            {f.repository} · {f.file_path}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                            {f.issue_line_count} line{f.issue_line_count === 1 ? "" : "s"}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <CostEstimateValue
                            formattedKnownValue={`$${f.estimated_monthly_cost.toLocaleString()}`}
                            coverage={costCoverage(f)}
                            className="text-sm font-bold text-severity-critical tabular-nums"
                            unavailableClassName="text-muted-foreground"
                          />
                          <ArrowRight
                            aria-hidden="true"
                            className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors"
                          />
                        </div>
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="lg:block">
        <SprintCapacityPanel
          selectedCount={summary.count}
          selectedMinutes={summary.minutes}
          selectedMonthlyCost={summary.costCoverage.knownTotal}
          selectedCostCoverage={summary.costCoverage}
          selectedIds={selectedIds}
          onCreateJiraEpic={handleCreateJiraEpic}
        />
      </div>
    </div>
  );
}
