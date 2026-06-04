import type { FindingSummary } from '@/lib/api';
import { PageH1 } from '@/components/dashboard/page-h1';

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

/**
 * Plan 4 Phase 2 Task 7.1 — GAP 1 closure.
 *
 * Pure RSC header for /findings. Renders the H1 + subtitle on every branch
 * (no-license / null / empty / populated / catch) so the page never shifts
 * (zero CLS), and conditionally appends the meta line
 * `N open · $X/mo at risk` when the populated branch passes a `findings` prop.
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
  const total = hasFindings
    ? findings!.reduce((acc, f) => acc + (f.estimated_monthly_cost || 0), 0)
    : 0;
  const dollarColor = total > 0 ? 'var(--mg-danger)' : undefined;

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
            {findings!.length} open
          </span>
          <span aria-hidden="true"> · </span>
          <span
            data-testid="findings-header-meta-dollars"
            className="font-mono tabular-nums"
            style={dollarColor ? { color: dollarColor } : undefined}
          >
            {formatUsd(total)}/mo at risk
          </span>
        </p>
      ) : null}
    </div>
  );
}
