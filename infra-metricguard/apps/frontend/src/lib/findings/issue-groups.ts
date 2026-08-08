import type { FindingSummary } from "@/lib/api";
import { classifierSignalSortRank } from "@/lib/findings/trace-labels";
import { costIsStated, summarizeCostCoverage } from "@/lib/findings/cost-state";

const severityOrder: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

export type FindingIssueSummary = FindingSummary & {
  issue_key: string;
  issue_line_count: number;
  issue_finding_ids: string[];
  issue_lines: FindingSummary[];
  cost_known_count: number;
  cost_withheld_count: number;
  cost_unknown_count: number;
};

function keyPart(value: string | null | undefined): string {
  return encodeURIComponent((value ?? "").trim());
}

export function findingIssueKey(
  finding: Pick<FindingSummary, "rule_id" | "repository" | "file_path">,
): string {
  return [
    keyPart(finding.rule_id),
    keyPart(finding.repository),
    keyPart(finding.file_path),
  ].join("|");
}

function createdAtMs(finding: Pick<FindingSummary, "created_at">): number {
  const parsed = Date.parse(finding.created_at);
  return Number.isFinite(parsed) ? parsed : 0;
}

function startLine(finding: Pick<FindingSummary, "start_line">): number {
  return typeof finding.start_line === "number" ? finding.start_line : 0;
}

function compareIssueLineOrder(a: FindingSummary, b: FindingSummary): number {
  const byLine = startLine(a) - startLine(b);
  if (byLine !== 0) return byLine;
  return createdAtMs(b) - createdAtMs(a);
}

function compareLatestLocation(a: FindingSummary, b: FindingSummary): number {
  const byDate = createdAtMs(b) - createdAtMs(a);
  if (byDate !== 0) return byDate;
  return startLine(b) - startLine(a);
}

function compareWorstClassification(a: FindingSummary, b: FindingSummary): number {
  const bySignal =
    classifierSignalSortRank(a.classification) -
    classifierSignalSortRank(b.classification);
  if (bySignal !== 0) return bySignal;

  const bySeverity =
    (severityOrder[a.severity] ?? 99) -
    (severityOrder[b.severity] ?? 99);
  if (bySeverity !== 0) return bySeverity;

  const aStated = costIsStated(a);
  const bStated = costIsStated(b);
  if (aStated !== bStated) return bStated ? 1 : -1;
  if (aStated) {
    const byCost = (b.estimated_monthly_cost ?? 0) - (a.estimated_monthly_cost ?? 0);
    if (byCost !== 0) return byCost;
  }

  return compareLatestLocation(a, b);
}

function compareWorstSeverity(a: FindingSummary, b: FindingSummary): number {
  const bySeverity =
    (severityOrder[a.severity] ?? 99) -
    (severityOrder[b.severity] ?? 99);
  if (bySeverity !== 0) return bySeverity;
  return compareWorstClassification(a, b);
}

function maxNumber(values: Array<number | null | undefined>): number | undefined {
  const finite = values.filter((value): value is number =>
    typeof value === "number" && Number.isFinite(value),
  );
  if (finite.length === 0) return undefined;
  return Math.max(...finite);
}

function buildIssue(lines: FindingSummary[], key: string): FindingIssueSummary {
  const fallbackLine = lines[0];
  if (!fallbackLine) {
    throw new Error(`Cannot build issue ${key} from an empty finding group`);
  }
  const issueLines = [...lines].sort(compareIssueLineOrder);
  const latestLocation = [...lines].sort(compareLatestLocation)[0] ?? fallbackLine;
  const worstClassification = [...lines].sort(compareWorstClassification)[0] ?? latestLocation;
  const worstSeverity = [...lines].sort(compareWorstSeverity)[0] ?? latestLocation;
  const cost = summarizeCostCoverage(lines);

  return {
    ...latestLocation,
    message: worstClassification.message || latestLocation.message,
    severity: worstSeverity.severity,
    classification: worstClassification.classification,
    matched_gate: worstClassification.matched_gate,
    ssa_sink: worstClassification.ssa_sink,
    estimated_monthly_cost: cost.knownTotal,
    cost_withheld:
      cost.knownCount === cost.totalCount
        ? false
        : cost.withheldCount === cost.totalCount
          ? true
          : null,
    confidence: maxNumber(lines.map((finding) => finding.confidence)) ?? latestLocation.confidence,
    confidence_score:
      maxNumber(lines.map((finding) => finding.confidence_score)) ??
      latestLocation.confidence_score,
    metric_cardinality:
      maxNumber(lines.map((finding) => finding.metric_cardinality)) ??
      latestLocation.metric_cardinality,
    observed_cardinality:
      maxNumber(lines.map((finding) => finding.observed_cardinality)) ??
      latestLocation.observed_cardinality,
    issue_key: key,
    issue_line_count: issueLines.length,
    issue_finding_ids: issueLines.map((finding) => finding.id),
    issue_lines: issueLines,
    cost_known_count: cost.knownCount,
    cost_withheld_count: cost.withheldCount,
    cost_unknown_count: cost.unknownCount,
  };
}

export function buildFindingIssues(findings: FindingSummary[]): FindingIssueSummary[] {
  const groups = new Map<string, FindingSummary[]>();
  for (const finding of findings) {
    const key = findingIssueKey(finding);
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }

  return [...groups.entries()]
    .map(([key, lines]) => buildIssue(lines, key))
    .sort(compareWorstClassification);
}

export function countIssueLines(issues: ReadonlyArray<FindingIssueSummary>): number {
  return issues.reduce((sum, issue) => sum + issue.issue_line_count, 0);
}
