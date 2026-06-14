'use client';
import { useCountUp } from '@/lib/motion/use-count-up';
import { useSeeItRunReducedMotion } from './see-it-run-phase-context';
import { SCAN, fmtMonthly, fmtAnnual } from './see-it-run-data';

export function ScanCompleteCard({ classified }: { classified: boolean }) {
  const reducedMotion = useSeeItRunReducedMotion();
  const target = classified ? Math.round(SCAN.trueDanger.monthlyUsd) : 0;
  // useCountUp is called unconditionally to honor the Rules of Hooks; its
  // result is ignored when reducedMotion is true (snapshot mode / prefers-
  // reduced-motion / static-complete default). The hook's own internal
  // useReducedMotion via motion/react still catches OS-level reduced motion;
  // the context-driven path additionally catches ?snapshot=true, which
  // motion/react's hook does not see.
  const animated = useCountUp(target);
  const monthly = reducedMotion ? target : animated;
  const total = SCAN.totalFindings;
  const bar = (n: number) => `${Math.max(4, Math.round((n / total) * 100))}%`;
  return (
    <div className="rounded-lg border border-cyan-400/40 bg-[#0a0e14] p-3 font-mono text-[11px]">
      <div className="mb-2 text-xs font-bold text-cyan-300">Scan Complete</div>
      <div className="flex items-center gap-2">
        <span className="rounded bg-red-500/15 px-2 py-0.5 text-lg font-bold text-red-400">
          {SCAN.grade}
        </span>
        <span className="font-bold text-yellow-300">
          ${monthly.toLocaleString('en-US')}/mo
        </span>
        <span className="text-muted-foreground">verified blast radius · {fmtAnnual()} if unfixed</span>
      </div>
      {/* hidden static figure so snapshot/non-animated reads have the exact string */}
      <span className="sr-only">{fmtMonthly()}</span>
      <div className="mt-3 space-y-1">
        <Row label="True Danger" count={SCAN.trueDanger.count} width={bar(SCAN.trueDanger.count)} color="bg-red-500" tone="text-red-400" />
        <Row label="Needs review" count={SCAN.needsReview.count} width={bar(SCAN.needsReview.count)} color="bg-yellow-500" tone="text-yellow-400" />
        <Row label="Noise suppressed" count={SCAN.noise.count} width={bar(SCAN.noise.count)} color="bg-emerald-600" tone="text-emerald-400" />
      </div>
    </div>
  );
}

function Row({ label, count, width, color, tone }:
  { label: string; count: number; width: string; color: string; tone: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`w-32 ${tone}`}>{count} {label}</span>
      <span className="h-2 flex-1 overflow-hidden rounded bg-white/5">
        <span className={`block h-full ${color} transition-[width] duration-700`} style={{ width }} />
      </span>
    </div>
  );
}
