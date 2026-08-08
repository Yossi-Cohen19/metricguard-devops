import type { FindingSummary } from '@/lib/api';
import { PageH1 } from '@/components/dashboard/page-h1';
import {
  classifierSignalKey,
  classifierSignalLabel,
  classifierSignalSortRank,
  type ClassifierSignalKey,
} from '@/lib/findings/trace-labels';
import { buildFindingIssues, countIssueLines } from '@/lib/findings/issue-groups';
import { summarizeCostCoverage } from '@/lib/findings/cost-state';
import { CostEstimateValue } from '@/components/findings/cost-estimate-value';

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function classificationSummary(
  findings: FindingSummary[],
): Array<{ key: ClassifierSignalKey; label: string; count: number }> {
  const counts = new Map<ClassifierSignalKey, number>();
  for (const finding of findings) {
    const key = classifierSignalKey(finding.classification);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => classifierSignalSortRank(a) - classifierSignalSortRank(b))
    .map(([key, count]) => ({
      key,
      count,
      label: lowerFirst(classifierSignalLabel(key)),
    }));
}

/**
 * Plan 4 Phase 2 Task 7.1 — GAP 1 closure.
 *
 * Pure RSC header for /findings. Renders the H1 + subtitle on every branch
 * (no-license / null / empty / populated / catch) so the page never shifts
 * (zero CLS), and conditionally appends the meta line
   * `N open issues · M lines · $X/mo at risk` when the populated branch passes a `findings` prop.
 *
 * The dollar amount uses `var(--mg-danger)` when the total monthly cost is
 * greater than 0; otherwise it stays muted so an empty state doesn't shout.
 */
export function FindingsHeader({
  findings,
}: {
  findings?: FindingSummary[];
} = {}) {
  const hasFindings = Array.isArray(findings);
  const openLines = hasFindings
    ? findings!.filter((f) => f.status === 'open')
    : [];
  const openIssues = buildFindingIssues(openLines);
  const openLineCount = countIssueLines(openIssues);
  const cost = summarizeCostCoverage(openLines);
  const classificationCounts = classificationSummary(openIssues);
  const dollarColor = cost.knownTotal > 0 ? 'var(--mg-danger)' : undefined;

  return (
    <div>
      {/* Plan 4 Phase 3 Inc 13 Task 13.9 — cross-page H1 icon-prefix rule. */}
      <PageH1 icon="findings">Findings</PageH1>
      <p className="text-sm text-muted-foreground">
        SARIF findings enriched with DFA engine confidence and FinOps impact scores.
      </p>
      {hasFindings ? (
        <p
          data-testid="findings-header-meta"
          className="mt-1 text-xs text-muted-foreground"
        >
          <span data-testid="findings-header-meta-open">
            {openIssues.length} open issue{openIssues.length === 1 ? '' : 's'}
          </span>
          <span aria-hidden="true"> · </span>
          <span data-testid="findings-header-meta-lines">
            {openLineCount} line{openLineCount === 1 ? '' : 's'}
          </span>
          <span aria-hidden="true"> · </span>
          <span
            data-testid="findings-header-meta-dollars"
            className="font-mono tabular-nums"
            style={dollarColor ? { color: dollarColor } : undefined}
          >
            <CostEstimateValue
              formattedKnownValue={`${formatUsd(cost.knownTotal)}/mo at risk`}
              coverage={cost}
            />
          </span>
          {classificationCounts.map(({ key, label, count }) => (
            <span key={key}>
              <span aria-hidden="true"> · </span>
              <span data-testid={`findings-header-meta-classification-${key.toLowerCase()}`}>
                {count} {label}
              </span>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
