import { DollarSign } from 'lucide-react';
import { CostEstimateValue } from '@/components/findings/cost-estimate-value';
import {
  costCoverageComplete,
  costCoverageText,
  type CostCoverage,
} from '@/lib/findings/cost-state';
import { cn } from '@/lib/utils';
import { AnimatedNumeral } from './animated-numeral.client';

export interface FinOpsDebtHeroProps {
  wasteUsd: number;
  savedUsd: number;
  wasteCoverage: CostCoverage;
  savedCoverage: CostCoverage;
  className?: string;
}

const fmt = (n: number) =>
  `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

/**
 * Spec 1 §5.2 cinematic-D hero — span-2 grid cell on the Engagement strip.
 * RSC-only wrapper; the count-up lives inside the <AnimatedNumeral /> client
 * island so this component itself does not import motion/react.
 */
export function FinOpsDebtHero({
  wasteUsd,
  savedUsd,
  wasteCoverage,
  savedCoverage,
  className,
}: FinOpsDebtHeroProps) {
  const coverageComplete =
    costCoverageComplete(wasteCoverage) && costCoverageComplete(savedCoverage);

  if (coverageComplete) {
    const remaining = Math.max(wasteUsd - savedUsd, 0);
    return (
      <div
        data-testid="finops-debt-hero"
        className={cn(
          'glass admin-finops-pulse relative overflow-hidden rounded-xl p-6 sm:col-span-2 lg:col-span-2',
          className,
        )}
      >
        <div
          data-testid="finops-debt-scanlines"
          className="admin-hero-scanlines"
          aria-hidden="true"
        />
        <div className="relative flex items-center justify-between pb-3">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            FinOps Debt Detected
          </p>
          <DollarSign
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-severity-critical"
          />
        </div>
        <p
          data-testid="finops-debt-numeral"
          className="admin-hero-numeral admin-hero-danger-glow relative"
        >
          <AnimatedNumeral value={wasteUsd} prefix="$" durationMs={1400} />
          {/* Static text-fallback for environments without the client island /
              for tests that read textContent on first paint. AnimatedNumeral
              owns the visible numeral; this span is hidden to assistive tech. */}
          <span className="sr-only">{fmt(wasteUsd)}</span>
        </p>
        <p
          data-testid="finops-debt-caption"
          className="relative italic text-sm text-muted-foreground mt-3"
        >
          {fmt(savedUsd)} of {fmt(wasteUsd)} resolved &rarr; {fmt(remaining)} in customer savings available
        </p>
      </div>
    );
  }

  const formattedWaste = fmt(wasteUsd);
  const formattedSaved = fmt(savedUsd);
  const wasteHeading = costCoverageComplete(wasteCoverage)
    ? 'FinOps Debt Detected'
    : wasteCoverage.knownCount > 0
      ? 'Known FinOps Debt Subtotal'
      : 'FinOps Debt Estimate Unavailable';
  return (
    <div
      data-testid="finops-debt-hero"
      className={cn(
        'glass admin-finops-pulse relative overflow-hidden rounded-xl p-6 sm:col-span-2 lg:col-span-2',
        className,
      )}
    >
      <div
        data-testid="finops-debt-scanlines"
        className="admin-hero-scanlines"
        aria-hidden="true"
      />
      <div className="relative flex items-center justify-between pb-3">
        <p
          data-testid="finops-debt-heading"
          className="text-xs font-medium text-muted-foreground uppercase tracking-wider"
        >
          {wasteHeading}
        </p>
        <DollarSign
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-severity-critical"
        />
      </div>
      <p
        data-testid="finops-debt-numeral"
        className="admin-hero-numeral admin-hero-danger-glow relative"
        aria-label={`${wasteHeading}: ${costCoverageText(formattedWaste, wasteCoverage)}`}
      >
        <CostEstimateValue
          formattedKnownValue={formattedWaste}
          coverage={wasteCoverage}
          testId="finops-debt-waste-value"
        />
      </p>
      <p
        data-testid="finops-debt-caption"
        className="relative italic text-sm text-muted-foreground mt-3"
      >
        <span className="block">
          Resolved: {" "}
          <CostEstimateValue
            formattedKnownValue={formattedSaved}
            coverage={savedCoverage}
            testId="finops-debt-saved-value"
          />
        </span>
        <span
          data-testid="finops-debt-remaining-unavailable"
          className="mt-1 block"
        >
          Remaining savings unavailable until both estimates are complete.
        </span>
      </p>
    </div>
  );
}
