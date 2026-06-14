import { SCAN } from './see-it-run-data';

// The block is the --fail-on high CLI severity gate, NOT a policy file
// (the source scan had policy_origin=missing). See spec §3.7.
export function PolicyGateBanner({ shown }: { shown: boolean }) {
  if (!shown) return null;
  return (
    <div className="rounded-lg border border-red-500/50 bg-red-500/5 p-3 font-mono text-[11px]">
      <div className="font-bold text-red-400">⛔ CI Gate · BLOCKED</div>
      <div className="mt-1 text-muted-foreground">
        This scan would FAIL CI · <span className="text-foreground">--fail-on high</span>:{' '}
        {SCAN.policy.highCount} HIGH + {SCAN.policy.criticalCount} CRITICAL
      </div>
    </div>
  );
}
