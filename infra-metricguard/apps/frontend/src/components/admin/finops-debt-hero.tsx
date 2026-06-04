import { DollarSign } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AnimatedNumeral } from './animated-numeral.client';

export interface FinOpsDebtHeroProps {
  wasteUsd: number;
  savedUsd: number;
  className?: string;
}

const fmt = (n: number) =>
  `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

/**
 * Spec 1 §5.2 cinematic-D hero — span-2 grid cell on the Engagement strip.
 * RSC-only wrapper; the count-up lives inside the <AnimatedNumeral /> client
 * island so this component itself does not import motion/react.
 */
export function FinOpsDebtHero({ wasteUsd, savedUsd, className }: FinOpsDebtHeroProps) {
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
