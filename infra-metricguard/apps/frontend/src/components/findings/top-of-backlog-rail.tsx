import Link from 'next/link';
import { compareByFixRoiDesc, fixRoi } from '@/lib/findings/fix-roi';
import { buildFindingIssues } from '@/lib/findings/issue-groups';
import type { FindingSummary } from '@/lib/api';
import { costCoverage, costCoverageComplete } from '@/lib/findings/cost-state';
import { CostEstimateValue } from '@/components/findings/cost-estimate-value';

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

function formatMin(f: Pick<FindingSummary, 'estimated_fix_minutes' | 'fix_effort'>): string {
  if (typeof f.estimated_fix_minutes === 'number') return `${f.estimated_fix_minutes}m`;
  // Bucket fallback matches lib/findings/fix-roi.ts.
  switch ((f.fix_effort || '').toUpperCase()) {
    case 'TRIVIAL': return '~5m';
    case 'SIMPLE':  return '~15m';
    case 'MODERATE':return '~60m';
    case 'COMPLEX': return '~240m';
    default:        return '~60m';
  }
}

export function TopOfBacklogRail({ findings }: { findings: FindingSummary[] }) {
  if (!findings || findings.length === 0) return null;
  const top = buildFindingIssues(findings).sort(compareByFixRoiDesc).slice(0, 3);

  return (
    <section
      aria-label="Top of backlog — highest fix-ROI issues"
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
    >
      {top.map((f) => {
        const coverage = costCoverage(f);
        return (
        <article
          key={f.id}
          data-testid="top-of-backlog-card"
          className="relative rounded-md border border-border bg-card p-4 pl-5 transition-colors hover:border-foreground/30"
          style={{ borderLeft: '2px solid var(--mg-danger)' }}
        >
          <div className="flex items-baseline justify-between gap-2">
            <code className="font-mono text-xs font-medium text-muted-foreground">{f.rule_id}</code>
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
              {costCoverageComplete(coverage) ? `${fixRoi(f).toFixed(0)} $/min` : 'ROI unavailable'}
            </span>
          </div>
          <p className="mt-2 truncate text-sm font-medium">{f.repository}</p>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{f.message || f.file_path}</p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            {f.issue_line_count} line{f.issue_line_count === 1 ? '' : 's'}
          </p>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <CostEstimateValue
              formattedKnownValue={`${formatUsd(f.estimated_monthly_cost)}/mo`}
              coverage={coverage}
              className="font-mono text-xl font-semibold tabular-nums"
              unavailableClassName="text-muted-foreground"
            />
            <span className="font-mono text-xs tabular-nums text-muted-foreground">{formatMin(f)}</span>
          </div>
          <Link
            href={`/findings/${f.id}`}
            className="mt-3 inline-flex h-7 items-center rounded-sm border border-border px-3 text-xs font-medium hover:bg-accent"
          >
            Open
          </Link>
        </article>
        );
      })}
    </section>
  );
}
