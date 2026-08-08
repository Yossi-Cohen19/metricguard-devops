"use client";

import {
  Fragment,
  useState,
  useMemo,
  useTransition,
  useCallback,
  useEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  createColumnHelper,
  flexRender,
  type SortingState,
} from "@tanstack/react-table";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { DURATION, EASE } from "@/lib/motion";
import {
  ArrowRight,
  ArrowUpDown,
  Calculator,
  Check,
  Code2,
  Copy,
  Cpu,
  DollarSign,
  Eye,
  EyeOff,
  Gauge,
  Tag,
  Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import type { FindingSummary } from "@/lib/api";
import { formatUsd } from "@/lib/format/usd";
import { estimateSourceLabel, estimateSourceTone } from "@/lib/impact-methodology";
import { cn } from "@/lib/utils";
import {
  bulkUpdateFindingsAction,
  type BulkUpdateFindingsActionResult,
} from "@/lib/actions";
import { fixRoi } from "@/lib/findings/fix-roi";
import { FINDING_IDS_MUTATE_CHUNK_SIZE, chunkArray } from "@/lib/waf-envelope";
import {
  buildFindingIssues,
  countIssueLines,
  type FindingIssueSummary,
} from "@/lib/findings/issue-groups";
import { FindingRowSSAChip } from "@/components/findings/finding-row-ssa-chip.client";
import { FindingClassificationBadge } from "@/components/findings/finding-classification-badge";
import { FindingsFilterPalette } from "@/components/findings/findings-filter-palette.client";
import { FindingsActiveFilterPills } from "@/components/findings/findings-active-filter-pills.client";
import {
  FindingsBulkActionBar,
  type BulkCommitResult,
  type BulkStatus,
} from "@/components/findings/findings-bulk-action-bar.client";
import { FindingRowPeekDrawer } from "@/components/findings/finding-row-peek-drawer.client";
import { FindingTraceFlow, type FindingTraceStage } from "@/components/findings/finding-trace-flow";
import { applyFilters, parseFilters, serializeFilters, type ActiveFilters } from "@/lib/findings/filter-axes";
import {
  classifierSignalKey,
  classifierSignalSortRank,
  humanizeClassifierSignal,
  humanizeTraceToken,
} from "@/lib/findings/trace-labels";
import { LCFL_STATUS_META } from "@/lib/lcfl-types";
import { costCoverage, costCoverageComplete, costIsStated } from "@/lib/findings/cost-state";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";

const columnHelper = createColumnHelper<FindingIssueSummary>();

// D1 — stagger-on-load + FLIP glide. `motion(TableRow)` keeps a valid <tr>
// inside <tbody> while letting the row animate (layout / opacity).
const MotionTableRow = motion.create(TableRow);

const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const severityVariant: Record<string, "critical" | "high" | "medium" | "low" | "info"> = {
  critical: "critical",
  high: "high",
  medium: "medium",
  low: "low",
  info: "info",
};

interface Props {
  data: FindingSummary[];
  licenseKey?: string;
}

function formatConfidence(finding: FindingSummary): string {
  const value = finding.confidence_score ?? finding.confidence ?? 0;
  const pct = value <= 1 ? value * 100 : value;
  return `${Math.round(pct)}%`;
}

function nonEmpty(value: string | null | undefined, fallback = "—"): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function formatLocation(finding: Pick<FindingSummary, "file_path" | "start_line">): string {
  return finding.start_line && finding.start_line > 0
    ? `${finding.file_path}:${finding.start_line}`
    : finding.file_path;
}

function sortIssueObservations(a: FindingSummary, b: FindingSummary): number {
  const classRank = (finding: FindingSummary) =>
    classifierSignalKey(finding.classification) === "TRUE_DANGER" ? 0 : 1;
  const byClass = classRank(a) - classRank(b);
  if (byClass !== 0) return byClass;

  const bySeverity = (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99);
  if (bySeverity !== 0) return bySeverity;

  const byFile = a.file_path.localeCompare(b.file_path);
  if (byFile !== 0) return byFile;

  return (a.start_line ?? 0) - (b.start_line ?? 0);
}

function formatSeries(value: number | null | undefined): string | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value.toLocaleString()
    : null;
}

function seriesForFinding(finding: FindingSummary): number | null {
  if (typeof finding.display_cardinality === "number" && finding.display_cardinality > 0) {
    return finding.display_cardinality;
  }
  if (typeof finding.metric_cardinality === "number" && finding.metric_cardinality > 0) {
    return finding.metric_cardinality;
  }
  if (typeof finding.observed_cardinality === "number" && finding.observed_cardinality > 0) {
    return finding.observed_cardinality;
  }
  return null;
}

function costPerThousand(finding: FindingSummary): string | null {
  if (!costIsStated(finding)) return null;
  const series = seriesForFinding(finding);
  if (!series) return null;
  const value = finding.estimated_monthly_cost / (series / 1000);
  if (!Number.isFinite(value)) return null;
  return formatUsd(value);
}

function OptionalMetric({
  value,
  fallback,
  className,
}: {
  value: string | null | undefined;
  fallback: string;
  className?: string;
}) {
  const text = value?.trim();
  if (!text) {
    return <p className="mt-1 truncate text-xs text-muted-foreground">{fallback}</p>;
  }
  return <p className={cn("mt-1 truncate font-mono text-xs tabular-nums", className)}>{text}</p>;
}

function evidenceSummary(finding: FindingSummary): string {
  const taint = Array.isArray(finding.taint_path)
    ? finding.taint_path.filter((hop) => hop.trim().length > 0)
    : [];
  if (taint.length > 0) return taint.slice(0, 3).join(" → ");

  const ssaTrace = finding.evidence?.ssa_trace?.find((entry) => entry.trim().length > 0);
  if (ssaTrace) return ssaTrace;

  const dfaReason = finding.evidence?.dfa_reasoning?.find((entry) => entry.trim().length > 0);
  if (dfaReason) return dfaReason;

  if (finding.why_risky?.trim()) return finding.why_risky.trim();
  if (finding.ssa_sink?.trim()) return `Sink: ${finding.ssa_sink.trim()}`;
  if (finding.classification?.trim()) return `Classifier verdict: ${finding.classification.trim()}`;
  return finding.message;
}

function lcflStatusMeta(status: string | null | undefined) {
  if (!status) return null;
  return status in LCFL_STATUS_META
    ? LCFL_STATUS_META[status as keyof typeof LCFL_STATUS_META]
    : null;
}

function lcflToneClass(tone: "neutral" | "success" | "danger" | "warning"): string {
  switch (tone) {
    case "success":
      return "border-success/30 bg-success/10 text-success";
    case "danger":
      return "border-severity-critical/30 bg-severity-critical/10 text-red-700 dark:text-severity-critical";
    case "warning":
      return "border-severity-medium/30 bg-severity-medium/10 text-amber-800 dark:text-severity-medium";
    default:
      return "border-border bg-muted/30 text-muted-foreground";
  }
}

async function bulkUpdateFindingsActionChunked(
  ids: string[],
  status: "suppressed" | "resolved" | "open",
): Promise<BulkUpdateFindingsActionResult> {
  if (ids.length <= FINDING_IDS_MUTATE_CHUNK_SIZE) {
    return bulkUpdateFindingsAction(ids, status);
  }

  let updated = 0;
  const committedIds: string[] = [];
  const chunks = chunkArray(ids, FINDING_IDS_MUTATE_CHUNK_SIZE);

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const result = await bulkUpdateFindingsAction(chunk, status);
    if (result.success) {
      updated += result.updated;
      committedIds.push(...chunk);
      continue;
    }

    const chunkCommitted = result.committedIds ?? [];
    const chunkCommittedSet = new Set(chunkCommitted);
    const chunkFailed = result.failedIds ?? chunk.filter((id) => !chunkCommittedSet.has(id));
    const remaining = chunks.slice(index + 1).flat();
    return {
      success: false,
      updated: updated + result.updated,
      error: result.error || `${committedIds.length + chunkCommitted.length} committed; ${chunkFailed.length + remaining.length} remain selected for retry.`,
      committedIds: [...committedIds, ...chunkCommitted],
      failedIds: [...chunkFailed, ...remaining],
    };
  }

  return { success: true, updated };
}

function EstimateSourceBadge({ finding }: { finding: FindingSummary }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-mono text-[10px] uppercase tracking-wider",
        estimateSourceTone(finding.display_estimate_source),
      )}
    >
      {estimateSourceLabel(finding.display_estimate_source)}
    </Badge>
  );
}

function InlineCopyValue({
  value,
  label,
  className,
  children,
}: {
  value: string | null | undefined;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const copyValue = value?.trim();

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!copyValue) return;

    try {
      await navigator.clipboard.writeText(copyValue);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  }

  return (
    <span className={cn("group/inline-copy inline-flex min-w-0 max-w-full items-center gap-1", className)}>
      <span className="min-w-0 truncate">{children}</span>
      {copyValue && (
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? `${label} copied` : label}
          className={cn(
            "shrink-0 rounded-md border p-1 opacity-0 transition-all focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40 group-hover/inline-copy:opacity-100",
            copied
              ? "border-success/35 bg-success/10 text-success opacity-100"
              : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
          )}
        >
          {copied ? (
            <Check aria-hidden="true" className="h-3 w-3" />
          ) : (
            <Copy aria-hidden="true" className="h-3 w-3" />
          )}
        </button>
      )}
    </span>
  );
}

function FindingSignalTrace({ finding }: { finding: FindingSummary }) {
  const ssaBacked = Boolean(finding.ssa_sink);
  const classifier = humanizeClassifierSignal(finding.classification, finding.matched_gate);
  const stages: FindingTraceStage[] = [
    {
      title: "Detection",
      eyebrow: "Source",
      body: formatLocation(finding),
      meta: finding.rule_id,
      tone: "info",
    },
    {
      title: "Classification",
      eyebrow: "Verdict",
      body: classifier || "Rule evidence requires review",
      meta: finding.cardinality_archetype ?? finding.category,
      tone: ssaBacked ? "danger" : "warning",
    },
    {
      title: "Metric sink",
      eyebrow: ssaBacked ? "SSA proof" : "DFA evidence",
      body: nonEmpty(finding.ssa_sink ?? finding.metric_name, "Metric sink evidence pending"),
      meta: finding.label_name ? `label ${finding.label_name}` : undefined,
      tone: "warning",
    },
  ];

  return (
    <FindingTraceFlow
      title="Deterministic SSA Taint Trace"
      stages={stages}
      verdictLabel={classifier || (ssaBacked ? "SSA proof" : "DFA evidence")}
      testId="finding-ssa-trace"
      layout="stacked"
    />
  );
}

function FindingSignalChips({ finding }: { finding: FindingSummary }) {
  const chips = [
    finding.label_name ? { label: "Label", value: finding.label_name, icon: Tag } : null,
    finding.metric_name ? { label: "Metric", value: finding.metric_name, icon: Gauge } : null,
    finding.category ? { label: "Category", value: finding.category, icon: Target } : null,
  ].filter(Boolean) as Array<{ label: string; value: string; icon: typeof Tag }>;

  if (chips.length === 0) return null;

  return (
    <div data-testid="finding-inspector-signal-chips" className="flex flex-wrap gap-1.5">
      {chips.map(({ label, value, icon: Icon }) => (
        <span
          key={`${label}:${value}`}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-background/60 px-2 py-1 text-xs"
        >
          <Icon aria-hidden="true" className="h-3 w-3 text-primary" />
          <span className="text-muted-foreground">{label}</span>
          <code className="max-w-[12rem] truncate font-mono text-foreground">{value}</code>
        </span>
      ))}
    </div>
  );
}

function FindingInspectorProvenance({ finding }: { finding: FindingSummary }) {
  const engine = [finding.engine_name, finding.engine_version].filter(Boolean).join(" ");
  const rows = [
    { label: "Rule", value: finding.rule_id },
    engine ? { label: "Engine", value: engine } : null,
    finding.classification ? { label: "Verdict", value: humanizeClassifierSignal(finding.classification) } : null,
    finding.matched_gate ? { label: "Gate", value: humanizeTraceToken(finding.matched_gate) } : null,
    finding.cardinality_class ? { label: "Class", value: humanizeTraceToken(finding.cardinality_class) } : null,
    finding.engine_confidence ? { label: "Confidence", value: humanizeTraceToken(finding.engine_confidence) } : null,
    finding.ssa_sink ? { label: "Sink", value: finding.ssa_sink } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>;

  return (
    <div data-testid="finding-inspector-provenance" className="rounded-lg border border-border/80 bg-background/50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Cpu aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Engine provenance
        </p>
      </div>
      <dl className="grid gap-1.5 text-xs">
        {rows.map((row) => (
          <div key={`${row.label}:${row.value}`} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="truncate font-mono">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function FindingInspectorSnippet({ finding }: { finding: FindingSummary }) {
  const snippet = finding.code_snippet?.trim();
  if (!snippet) return null;
  return (
    <div data-testid="finding-inspector-snippet" className="rounded-lg border border-border/80 bg-background/50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Source snippet
          </p>
        </div>
        <span className="truncate font-mono text-[10px] text-muted-foreground">
          {formatLocation(finding)}
        </span>
      </div>
      <pre className="max-h-28 overflow-hidden whitespace-pre-wrap rounded-md bg-muted/35 p-2 text-xs leading-5">
        <code>{snippet}</code>
      </pre>
    </div>
  );
}

function IssueObservationLines({
  anchorId,
  observations,
}: {
  anchorId: string;
  observations: FindingSummary[];
}) {
  return (
    <div
      id={`issue-observations-${anchorId}`}
      data-testid="finding-issue-observations"
      className="rounded-lg border border-border/80 bg-background/80 p-3 shadow-[inset_0_1px_0_hsl(var(--border)/0.55)]"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Active issue lines
        </p>
        <span className="font-mono text-[10px] text-muted-foreground">
          {observations.length} line{observations.length === 1 ? "" : "s"}
        </span>
      </div>
      {observations.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No line rows were returned for this issue.
        </p>
      ) : (
        <div className="space-y-2">
          {observations.map((observation) => {
            const snippet = observation.code_snippet?.trim();
            return (
              <div
                key={observation.id}
                data-testid="finding-issue-observation-row"
                className="rounded-md border border-border/70 bg-muted/20 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 max-w-full truncate font-mono text-xs text-foreground">
                    {formatLocation(observation)}
                  </code>
                  <FindingClassificationBadge
                    classification={observation.classification}
                    matchedGate={observation.matched_gate}
                  />
                  <Badge variant={severityVariant[observation.severity] ?? "default"}>
                    {observation.severity}
                  </Badge>
                </div>
                {snippet ? (
                  <pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-neutral-950 p-2 text-xs leading-5 text-neutral-200">
                    <code>{snippet}</code>
                  </pre>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">Snippet unavailable in findings payload.</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function FindingInspector({
  finding,
  index,
  total,
}: {
  finding: FindingSummary | null;
  index: number;
  total: number;
}) {
  if (!finding) {
    return (
      <Card className="h-full border-dashed bg-card/50">
        <CardContent className="flex min-h-[360px] items-center justify-center p-6 text-center text-sm text-muted-foreground">
          No issue selected.
        </CardContent>
      </Card>
    );
  }

  const roi = fixRoi(finding);
  const effort = finding.fix_effort
    ? `${finding.fix_effort}${finding.estimated_fix_minutes ? ` · ${finding.estimated_fix_minutes}m` : ""}`
    : "Unscored";
  const lcflMeta = lcflStatusMeta(finding.lcfl_status);
  const series = seriesForFinding(finding);
  const findingCost = costCoverage(finding);

  return (
    <Card className="sticky top-20 h-fit overflow-hidden border-primary/20 bg-card/85 shadow-[0_18px_80px_rgba(15,23,42,0.22)] backdrop-blur">
      <CardContent className="p-0">
        <div className="border-b border-border bg-[radial-gradient(circle_at_top_left,hsl(var(--primary)/0.16),transparent_34%),linear-gradient(135deg,hsl(var(--card)),hsl(var(--background)))] p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
                Finding {index + 1} / {total}
              </p>
              <InlineCopyValue value={finding.rule_id} label="Copy rule id" className="mt-2">
                <p className="break-words font-mono text-sm font-semibold">{finding.rule_id}</p>
              </InlineCopyValue>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <FindingClassificationBadge
                classification={finding.classification}
                matchedGate={finding.matched_gate}
              />
              <Badge variant={severityVariant[finding.severity] ?? "default"}>
                {finding.severity}
              </Badge>
            </div>
          </div>
          <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">{finding.message}</p>
        </div>

        <div className="grid grid-cols-3 border-b border-border text-sm">
          <div className="border-r border-border p-4">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <DollarSign aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px] uppercase tracking-wider">Waste</span>
            </div>
            <CostEstimateValue
              formattedKnownValue={formatUsd(finding.estimated_monthly_cost)}
              coverage={findingCost}
              className="mt-2 block font-mono text-lg font-semibold tabular-nums text-severity-critical"
              unavailableClassName="text-muted-foreground"
              testId="finding-inspector-cost"
            />
            <div className="mt-2">
              <EstimateSourceBadge finding={finding} />
            </div>
          </div>
          <div className="border-r border-border p-4">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Target aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px] uppercase tracking-wider">Confidence</span>
            </div>
            <p className="mt-2 font-mono text-lg font-semibold tabular-nums">
              {formatConfidence(finding)}
            </p>
          </div>
          <div className="p-4">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Calculator aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px] uppercase tracking-wider">Fix ROI</span>
            </div>
            <p className="mt-2 font-mono text-lg font-semibold tabular-nums">
              {costCoverageComplete(findingCost) ? roi.toFixed(0) : '—'}
            </p>
          </div>
        </div>

        <div className="space-y-5 p-5">
          <FindingSignalChips finding={finding} />

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border border-border/80 bg-background/50 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Owner</p>
              {finding.owner?.trim() ? (
                <InlineCopyValue value={finding.owner} label="Copy owner" className="mt-1">
                  <p className="truncate font-mono text-primary">{finding.owner}</p>
                </InlineCopyValue>
              ) : (
                <p className="mt-1 truncate text-xs text-muted-foreground">Not assigned</p>
              )}
            </div>
            <div className="rounded-lg border border-border/80 bg-background/50 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Effort</p>
              <p className="mt-1 truncate font-medium">{effort}</p>
            </div>
            <div className="col-span-2 rounded-lg border border-border/80 bg-background/50 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Location</p>
              <InlineCopyValue value={finding.file_path} label="Copy file path" className="mt-1">
                <p className="truncate font-mono text-xs text-muted-foreground">{finding.file_path}</p>
              </InlineCopyValue>
            </div>
            <div className="rounded-lg border border-border/80 bg-background/50 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Series</p>
              <OptionalMetric
                value={formatSeries(series)}
                fallback="No series data"
              />
              {finding.display_cardinality_source && (
                <p className="mt-1 truncate text-[11px] text-muted-foreground">
                  {finding.display_cardinality_source}
                </p>
              )}
            </div>
            <div className="rounded-lg border border-border/80 bg-background/50 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Cost/1k</p>
              <OptionalMetric
                value={costPerThousand(finding)}
                fallback="Requires series data"
                className="text-severity-critical"
              />
            </div>
          </div>

          <FindingInspectorProvenance finding={finding} />

          <FindingInspectorSnippet finding={finding} />

          <FindingSignalTrace finding={finding} />

          <div data-testid="finding-inspector-evidence" className="rounded-lg border border-border/80 bg-background/50 p-3 text-sm">
            <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Evidence summary
            </p>
            <p className="mt-2 line-clamp-4 text-xs leading-5 text-muted-foreground">
              {evidenceSummary(finding)}
            </p>
          </div>

          {lcflMeta && (
            <div
              data-testid="finding-lcfl-evidence"
              className="rounded-lg border border-border/80 bg-background/50 p-3 text-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Live cardinality
                </p>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider",
                    lcflToneClass(lcflMeta.tone),
                  )}
                >
                  {lcflMeta.label}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-muted-foreground">Provider</dt>
                  <dd className="mt-1 truncate font-mono">
                    {finding.observed_provider?.trim() ? (
                      finding.observed_provider
                    ) : (
                      <span className="text-muted-foreground">Not reported</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Window</dt>
                  <dd className="mt-1 truncate font-mono">
                    {finding.observed_window?.trim() ? (
                      finding.observed_window
                    ) : (
                      <span className="text-muted-foreground">Not reported</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Series</dt>
                  <dd className="mt-1 truncate font-mono tabular-nums">
                    {typeof finding.observed_cardinality === "number" ? (
                      finding.observed_cardinality.toLocaleString()
                    ) : (
                      <span className="text-muted-foreground">Not observed</span>
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          <Link
            href={`/findings/${finding.id}`}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Open finding
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

export function EnhancedFindingsTable({ data, licenseKey }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  // D1 — entrance stagger fires ONCE on first mount. Subsequent filter/sort
  // changes are user-initiated, so they glide via `layout` with ZERO delay
  // (delays are forbidden on user-initiated transitions — motion.ts §choreography).
  const prefersReducedMotion = useReducedMotion();
  const hasMountedRef = useRef(false);
  useEffect(() => {
    hasMountedRef.current = true;
  }, []);

  // URL-backed filter state — persisted across refresh and shareable.
  const severityFilter = searchParams.get("severity") || "all";
  const showSuppressed = searchParams.get("suppressed") === "1";

  const setQueryParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(searchParams.toString());
      if (value === null || value === "" || value === "all" || value === "0") {
        next.delete(key);
      } else {
        next.set(key, value);
      }
      const qs = next.toString();
      // Wrap in startTransition so rapid filter clicks don't spam the
      // route segment; React batches non-urgent route updates.
      startTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [pathname, router, searchParams],
  );

  const setSeverityFilter = (sev: string) => setQueryParam("severity", sev);
  const setShowSuppressed = (on: boolean) => setQueryParam("suppressed", on ? "1" : null);

  // Spec 2 §4.2(c): URL-backed ActiveFilters across 7 axes.
  const filters: ActiveFilters = useMemo(
    () => parseFilters(searchParams),
    [searchParams],
  );
  const writeFilters = useCallback((next: ActiveFilters) => {
    const qs = serializeFilters(next);
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }, [pathname, router]);
  // rank=69: split the boolean toggle and the array-axis toggle into
  // discriminated branches so the type checker can see that
  // toggleBooleanAxis sets a boolean field and toggleArrayAxis pushes/
  // pulls a string from an array field. Drops the as-never + as-string[]
  // casts. JSON.parse(JSON.stringify) is replaced with a shallow spread
  // for the array fields (boolean fields don't need deep copies).
  const toggleBooleanAxis = useCallback((axis: 'has_ssa') => {
    writeFilters({ ...filters, [axis]: !filters[axis] });
  }, [filters, writeFilters]);
  const toggleArrayAxis = useCallback(
    (axis: Exclude<keyof ActiveFilters, 'has_ssa'>, value: string) => {
      const current = filters[axis];
      const i = current.indexOf(value);
      const updated = i >= 0
        ? [...current.slice(0, i), ...current.slice(i + 1)]
        : [...current, value];
      writeFilters({ ...filters, [axis]: updated });
    },
    [filters, writeFilters],
  );
  const toggleFilter = useCallback((axis: keyof ActiveFilters, value: string | null) => {
    if (value === null) {
      if (axis === 'has_ssa') toggleBooleanAxis(axis);
      return;
    }
    if (axis !== 'has_ssa') toggleArrayAxis(axis, value);
  }, [toggleBooleanAxis, toggleArrayAxis]);

  // Default triage order: severity band first, then classifier verdict, then impact.
  const [sorting, setSorting] = useState<SortingState>([
    { id: 'severity', desc: false },
    { id: 'classification', desc: false },
    { id: 'estimated_monthly_cost', desc: true },
  ]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const preserveFailedBulkSubset = useCallback((result: {
    success: false;
    committedIds?: string[];
    failedIds?: string[];
  }) => {
    if (result.committedIds?.length && result.failedIds?.length) {
      setSelectedIds(new Set(result.failedIds));
      router.refresh();
    }
  }, [router]);

  async function handleBulkAction(status: "suppressed" | "resolved") {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const label = status === "suppressed" ? "Suppress" : "Resolve";
    startTransition(async () => {
      try {
        const result = await bulkUpdateFindingsActionChunked(ids, status);
        if (result.success) {
          toast.success(`${result.updated} line${result.updated !== 1 ? "s" : ""} ${status}`);
          setSelectedIds(new Set());
          router.refresh();
        } else {
          preserveFailedBulkSubset(result);
          toast.error(`Failed to ${label.toLowerCase()} lines`, {
            description: result.error,
          });
        }
      } catch (err) {
        toast.error(`Failed to ${label.toLowerCase()} lines`, {
          description: err instanceof Error ? err.message : "Bulk action failed. Selection was preserved so you can retry.",
        });
      }
    });
  }

  // Spec 2 §4.2(d): bulk-action bar onCommit contract — adapts the (ids, status)
  // shape to the existing bulkUpdateFindingsAction (already returns the
  // {success, updated, error} envelope). 4 s undo lives inside the bar.
  const handleBulkCommit = useCallback(
    async (ids: string[], status: BulkStatus): Promise<BulkCommitResult> => {
      try {
        const result = await bulkUpdateFindingsActionChunked(ids, status);
        if (result.success) {
          toast.success(`${result.updated} line${result.updated !== 1 ? "s" : ""} ${status}`);
          router.refresh();
          return { success: true };
        }
        preserveFailedBulkSubset(result);
        const error = result.error || "Bulk action failed. Selection was preserved so you can retry.";
        toast.error(`Failed to ${status} lines`, { description: error });
        return {
          success: false,
          error,
          committedIds: result.committedIds,
          failedIds: result.failedIds,
        };
      } catch (err) {
        const error = err instanceof Error ? err.message : "Bulk action failed. Selection was preserved so you can retry.";
        toast.error(`Failed to ${status} lines`, { description: error });
        return { success: false, error };
      }
    },
    [preserveFailedBulkSubset, router],
  );
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  // Spec 2 §4.2(e): hover-peek drawer. 300 ms hover-delay opens a thin
  // drawer under the row. One-at-a-time invariant via single peekId.
  // Disabled on touch + prefers-reduced-motion.
  const [peekId, setPeekId] = useState<string | null>(null);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [peekDisabled, setPeekDisabled] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPeekDisabled(touch || reduce);
  }, []);
  useEffect(() => () => {
    if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
  }, []);
  const onRowEnter = useCallback(
    (id: string) => {
      if (peekDisabled || !licenseKey) return;
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
      peekTimerRef.current = setTimeout(() => setPeekId(id), 300);
    },
    [peekDisabled, licenseKey],
  );
  const onRowLeave = useCallback(() => {
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
  }, []);
  const closePeek = useCallback(() => setPeekId(null), []);

  const filteredData = useMemo(() => {
    // Spec §4.2(c): cmdk palette drives filters across 7 axes (severity legacy URL
    // tolerated by parseFilters). showSuppressed remains a separate hide/show toggle.
    let result = applyFilters(data, filters);
    if (!showSuppressed) {
      result = result.filter(f => f.status === "open");
    }
    return result;
  }, [data, filters, showSuppressed]);

  const issueRows = useMemo(() => buildFindingIssues(filteredData), [filteredData]);
  const visibleLineIds = useMemo(
    () => issueRows.flatMap((issue) => issue.issue_finding_ids),
    [issueRows],
  );
  const selectedIssueCount = useMemo(
    () => issueRows.filter((issue) => issue.issue_finding_ids.some((id) => selectedIds.has(id))).length,
    [issueRows, selectedIds],
  );

  useEffect(() => {
    if (expandedRowId && !issueRows.some((issue) => issue.id === expandedRowId)) {
      setExpandedRowId(null);
    }
  }, [expandedRowId, issueRows]);

  const [activeFindingId, setActiveFindingId] = useState<string | null>(issueRows[0]?.id ?? null);
  useEffect(() => {
    if (issueRows.length === 0) {
      setActiveFindingId(null);
      return;
    }
    if (!activeFindingId || !issueRows.some((finding) => finding.id === activeFindingId)) {
      setActiveFindingId(issueRows[0].id);
    }
  }, [activeFindingId, issueRows]);

  useEffect(() => {
    if (issueRows.length === 0) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "j" && event.key !== "k") return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable ||
          target.closest('[role="dialog"]')
        ) {
          return;
        }
      }

      event.preventDefault();
      const currentIndex = Math.max(
        0,
        issueRows.findIndex((finding) => finding.id === activeFindingId),
      );
      const nextIndex =
        event.key === "j"
          ? Math.min(issueRows.length - 1, currentIndex + 1)
          : Math.max(0, currentIndex - 1);
      setActiveFindingId(issueRows[nextIndex]?.id ?? null);
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFindingId, issueRows]);

  const activeFinding = useMemo(
    () => issueRows.find((finding) => finding.id === activeFindingId) ?? null,
    [activeFindingId, issueRows],
  );
  const activeIndex = activeFinding
    ? Math.max(0, issueRows.findIndex((finding) => finding.id === activeFinding.id))
    : 0;

  // Spec 2 §4.2(d): the bulk bar reads the intent-preview totals (savings + minutes)
  // off the selected rows, so we hand it the FindingSummary shape, not just ids.
  const selectedRows = useMemo(
    () => filteredData.filter((f) => selectedIds.has(f.id)),
    [filteredData, selectedIds],
  );

  const columns = useMemo(() => [
    columnHelper.display({
      id: "select",
      header: () => (
        <Checkbox
          checked={visibleLineIds.length > 0 && visibleLineIds.every((id) => selectedIds.has(id))}
          onCheckedChange={(checked) => {
            if (checked) {
              setSelectedIds(new Set(visibleLineIds));
            } else {
              setSelectedIds(new Set());
            }
          }}
          aria-label="Select all visible issue lines"
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.original.issue_finding_ids.every((id) => selectedIds.has(id))}
          onCheckedChange={(checked) => {
            setSelectedIds((current) => {
              const next = new Set(current);
              for (const id of row.original.issue_finding_ids) {
                if (checked) next.add(id);
                else next.delete(id);
              }
              return next;
            });
          }}
          aria-label={`Select issue ${row.original.rule_id}`}
          onClick={(e) => e.stopPropagation()}
        />
      ),
      size: 40,
    }),
    columnHelper.accessor("rule_id", {
      header: "Rule",
      cell: (info) => {
        const row = info.row.original;
        const hasSsaChip = classifierSignalKey(row.classification) === 'TRUE_DANGER' && !!row.ssa_sink;
        return (
          <span
            className="inline-flex items-center"
            // Plan 4 Phase 2 Task 7.6 — populated-state audit harness selector.
            // Only stamped when the chip will actually render so the
            // /preview/findings audit fixture proves the SSA surface mounts.
            data-testid={hasSsaChip ? 'finding-row-ssa-chip' : undefined}
          >
            <InlineCopyValue value={info.getValue()} label="Copy rule id" className="max-w-[13rem]">
              <code className="text-xs font-mono">{info.getValue()}</code>
            </InlineCopyValue>
            <FindingRowSSAChip
              classification={row.classification}
              ssaSink={row.ssa_sink}
            />
          </span>
        );
      },
    }),
    columnHelper.accessor("classification", {
      header: ({ column }) => (
        <button
          className="flex cursor-pointer items-center gap-1"
          onClick={() => column.toggleSorting()}
        >
          Classification <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => (
        <FindingClassificationBadge
          classification={info.row.original.classification}
          matchedGate={info.row.original.matched_gate}
        />
      ),
      sortingFn: (a, b) =>
        classifierSignalSortRank(a.original.classification) -
        classifierSignalSortRank(b.original.classification),
    }),
    columnHelper.accessor("severity", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
        >
          Severity <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const val = info.getValue();
        return <Badge variant={severityVariant[val] ?? "default"}>{val}</Badge>;
      },
      sortingFn: (a, b) => severityOrder[a.original.severity] - severityOrder[b.original.severity],
    }),
    columnHelper.accessor("repository", {
      header: "Repository",
      cell: (info) => <span className="text-muted-foreground text-sm">{info.getValue()}</span>,
    }),
    columnHelper.accessor("file_path", {
      header: "Location",
      cell: (info) => (
        <div className="flex max-w-[18rem] flex-col items-start gap-1">
          <InlineCopyValue value={formatLocation(info.row.original)} label="Copy location" className="max-w-full">
            <code className="text-xs font-mono text-muted-foreground">{formatLocation(info.row.original)}</code>
          </InlineCopyValue>
          <Badge variant="outline" className="font-mono text-[10px]">
            {info.row.original.issue_line_count} line{info.row.original.issue_line_count === 1 ? "" : "s"}
          </Badge>
        </div>
      ),
    }),
    columnHelper.accessor("owner", {
      header: "Owner",
      cell: (info) => {
        const val = info.getValue();
        return val ? (
          <InlineCopyValue value={val} label="Copy owner" className="max-w-[9rem]">
            <span className="text-xs font-mono text-primary">{val}</span>
          </InlineCopyValue>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    }),
    columnHelper.accessor((row) => fixRoi(row), {
      id: 'fix_roi',
      header: 'Fix-ROI',
      cell: (info) => {
        const coverage = costCoverage(info.row.original);
        return (
          <span className="font-mono tabular-nums text-xs text-muted-foreground">
            {costCoverageComplete(coverage) ? `${info.getValue<number>().toFixed(0)} $/min` : '—'}
          </span>
        );
      },
      sortingFn: (a, b) => fixRoi(a.original) - fixRoi(b.original),
    }),
    columnHelper.accessor("estimated_monthly_cost", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
        >
          Est. Cost <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const coverage = costCoverage(info.row.original);
        return (
        <div className="flex flex-col items-start gap-1">
          <span className="font-mono text-sm text-severity-critical font-medium tabular-nums">
            {/* Audit batch rank=16 — locale-locked en-US formatter avoids SSR
                vs client-hydration thousands-separator divergence. */}
            <CostEstimateValue
              formattedKnownValue={formatUsd(info.getValue())}
              coverage={coverage}
              unavailableClassName="text-muted-foreground"
            />
          </span>
          <EstimateSourceBadge finding={info.row.original} />
        </div>
        );
      },
      sortingFn: (a, b) => {
        const aStated = costIsStated(a.original);
        const bStated = costIsStated(b.original);
        if (aStated !== bStated) return aStated ? 1 : -1;
        return aStated
          ? a.original.estimated_monthly_cost - b.original.estimated_monthly_cost
          : 0;
      },
    }),
    columnHelper.accessor("confidence", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
        >
          Confidence <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const row = info.row.original;
        const val = row.confidence_score ?? info.getValue();
        const pct = Math.round(val * 100);
        const color =
          pct >= 90 ? "text-severity-resolved" :
          pct >= 70 ? "text-severity-medium" :
          "text-severity-critical";
        return <span className={`text-sm font-medium tabular-nums ${color}`}>{pct}%</span>;
      },
    }),
    columnHelper.accessor("lcfl_status", {
      header: "LCFL",
      cell: (info) => {
        const meta = lcflStatusMeta(info.getValue());
        if (!meta) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <Badge
            variant="outline"
            className={cn(
              "font-mono text-[10px] uppercase tracking-wider",
              lcflToneClass(meta.tone),
            )}
          >
            {meta.label}
          </Badge>
        );
      },
    }),
    columnHelper.accessor("fix_priority_score", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
        >
          Priority <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const val = info.getValue();
        if (val == null) return <span className="text-xs text-muted-foreground">—</span>;
        const color = val >= 80 ? "text-severity-critical" : val >= 50 ? "text-severity-medium" : "text-muted-foreground";
        return <span className={`text-sm font-bold tabular-nums ${color}`}>{val}</span>;
      },
    }),
    columnHelper.accessor("fix_effort", {
      header: "Effort",
      cell: (info) => {
        const val = info.getValue();
        if (!val) return <span className="text-xs text-muted-foreground">—</span>;
        const minutes = info.row.original.estimated_fix_minutes;
        const color: Record<string, string> = { TRIVIAL: "text-severity-resolved", SIMPLE: "text-severity-low", MODERATE: "text-severity-medium", COMPLEX: "text-severity-critical" };
        return (
          <span className={`text-xs font-medium ${color[val] ?? "text-muted-foreground"}`}>
            {val}{minutes ? ` ~${minutes}m` : ""}
          </span>
        );
      },
    }),
    columnHelper.accessor("status", {
      header: "Status",
      cell: (info) => {
        const val = info.getValue();
        if (val === "resolved") return <Badge variant="success">Resolved</Badge>;
        if (val === "suppressed") return <Badge variant="secondary">Suppressed</Badge>;
        return <Badge variant="outline">Open</Badge>;
      },
    }),
  ], [selectedIds, visibleLineIds]);

  const table = useReactTable({
    data: issueRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 15 } },
  });

  const hiddenCount = data.filter(f => f.status !== "open").length;
  const visibleLineCount = countIssueLines(issueRows);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FindingsFilterPalette data={data} filters={filters} onToggle={toggleFilter} />
          <FindingsActiveFilterPills filters={filters} onRemove={toggleFilter} />
        </div>

        <div className="flex items-center gap-3">
          {hiddenCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSuppressed(!showSuppressed)}
              className="gap-1.5 text-xs cursor-pointer"
            >
              {showSuppressed
                ? <EyeOff aria-hidden="true" className="h-3.5 w-3.5" />
                : <Eye aria-hidden="true" className="h-3.5 w-3.5" />}
              {showSuppressed ? "Hide" : "Show"} {hiddenCount} closed
            </Button>
          )}

              {selectedIds.size > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {selectedIssueCount} issue{selectedIssueCount === 1 ? "" : "s"} · {selectedIds.size} line{selectedIds.size === 1 ? "" : "s"} selected
                  </span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs cursor-pointer"
                disabled={isPending}
                onClick={() => handleBulkAction("suppressed")}
              >
                {isPending ? "Updating…" : "Suppress"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs cursor-pointer"
                disabled={isPending}
                onClick={() => handleBulkAction("resolved")}
              >
                {isPending ? "Updating…" : "Resolve"}
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,0.55fr)]">
        <div className="min-w-0 space-y-3">
          {/* Table with horizontal scroll on small screens */}
          <Card className="overflow-hidden border-border/80 bg-card/70">
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <TableRow key={headerGroup.id}>
                      {headerGroup.headers.map((header) => (
                        <TableHead key={header.id}>
                          {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                        </TableHead>
                      ))}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                        No issues found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    <AnimatePresence initial={false}>
                    {table.getRowModel().rows.map((row, index) => {
                      const classificationKey = classifierSignalKey(row.original.classification);
                      const isSsaDanger =
                        classificationKey === "TRUE_DANGER" &&
                        !!row.original.ssa_sink;
                      const isTrueDanger = classificationKey === "TRUE_DANGER";
                      const isNoise = classificationKey === "NOISE";
                      const isSuppressed = row.original.status === "suppressed";
                      const f = row.original;
                      const isActive = activeFindingId === f.id;
                      const isExpanded = expandedRowId === f.id;
                      const issueObservations = [...f.issue_lines].sort(sortIssueObservations);
                      const rowClasses = cn(
                        "cursor-pointer transition-colors outline-none focus-visible:bg-accent/40 focus-visible:ring-1 focus-visible:ring-primary/40",
                        isActive ? "bg-primary/[0.02] shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-accent/25",
                        isSuppressed ? "opacity-50" : "",
                        isNoise ? "opacity-60" : "",
                      );
                      const showPeek = peekId === f.id && !!licenseKey;
                      // D1 — stagger delay ONLY on the very first mount; cap at
                      // 6 items so total entrance stagger stays <= ~240ms even
                      // with 15 rows. Filter/sort re-renders (hasMountedRef true)
                      // and reduced-motion both skip the offset + delay.
                      const animateEntrance = !prefersReducedMotion;
                      const staggerDelay =
                        animateEntrance && !hasMountedRef.current
                          ? Math.min(index, 5) * 0.04
                          : 0;
                      return (
                        <Fragment key={row.id}>
                          <MotionTableRow
                            layout={!prefersReducedMotion}
                            initial={animateEntrance ? { opacity: 0, y: 6 } : false}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0 }}
                            transition={{
                              duration: prefersReducedMotion ? 0 : DURATION.base,
                              ease: EASE.outQuart,
                              delay: staggerDelay,
                            }}
                            data-row-animated=""
                            className={rowClasses}
                            style={isTrueDanger ? { borderLeft: "2px solid var(--mg-danger)" } : undefined}
                            data-ssa-danger={isSsaDanger ? "true" : undefined}
                            // Plan 4 Phase 2 Task 7.6 — populated-state audit harness.
                            // Each row is a peek-drawer trigger (mouseenter -> 300 ms ->
                            // setPeekId). Stamped here so /preview/findings can assert
                            // the surface is mounted without exercising hover timing.
                            data-testid="finding-row-peek-trigger"
                            tabIndex={0}
                            aria-selected={isActive}
                            data-expanded={isExpanded ? "true" : undefined}
                            onClick={() => {
                              setActiveFindingId(f.id);
                              setExpandedRowId((current) => current === f.id ? null : f.id);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") router.push(`/findings/${f.id}`);
                              if (event.key === " ") {
                                event.preventDefault();
                                setActiveFindingId(f.id);
                                setExpandedRowId((current) => current === f.id ? null : f.id);
                              }
                            }}
                            onMouseEnter={() => onRowEnter(f.id)}
                            onMouseLeave={onRowLeave}
                          >
                            {row.getVisibleCells().map((cell) => {
                              const isCheckbox = cell.column.id === "select";
                              if (isCheckbox) {
                                return (
                                  <TableCell key={cell.id}>
                                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                  </TableCell>
                                );
                              }
                              return (
                                <TableCell key={cell.id} className="px-4 py-3">
                                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </TableCell>
                              );
                            })}
                          </MotionTableRow>
                          {isExpanded && (
                            <TableRow data-testid="finding-issue-observations-row">
                              <TableCell colSpan={columns.length} className="bg-muted/10 p-3">
                                <IssueObservationLines anchorId={f.id} observations={issueObservations} />
                              </TableCell>
                            </TableRow>
                          )}
                          {showPeek && licenseKey && (
                            <TableRow>
                              <TableCell colSpan={columns.length} className="p-2 bg-muted/10">
                                <FindingRowPeekDrawer
                                  openId={peekId}
                                  licenseKey={licenseKey}
                                  filePath={f.file_path}
                                  startLine={f.start_line ?? 0}
                                  findingId={f.id}
                                  onClose={closePeek}
                                />
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                    </AnimatePresence>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Pagination */}
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {issueRows.length} issue{issueRows.length === 1 ? "" : "s"} ·{" "}
              {visibleLineCount} line{visibleLineCount === 1 ? "" : "s"}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
                className="cursor-pointer"
              >
                Previous
              </Button>
              <span>
                Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
                className="cursor-pointer"
              >
                Next
              </Button>
            </div>
          </div>
        </div>

        <FindingInspector finding={activeFinding} index={activeIndex} total={issueRows.length} />
      </div>

      {/*
        Plan 4 Phase 2 Task 7.6 — populated-state audit harness slot.
        FindingsBulkActionBar is conditionally mounted (only when at least one
        row is selected). The slot wrapper is always present so the
        /preview/findings audit harness can assert the bar mount point exists
        without driving a selection. Behaviour is unchanged: the inner bar
        still renders/animates only when `selectedRows.length > 0`.
      */}
      <div data-testid="findings-bulk-action-bar">
        <FindingsBulkActionBar
          selected={selectedRows}
          onCommit={handleBulkCommit}
          onClear={clearSelection}
        />
      </div>
    </div>
  );
}
