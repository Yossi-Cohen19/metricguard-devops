import { Terminal } from "lucide-react";

export function HeroEmptyNoScans() {
  return (
    <div
      data-hero-variant="no-scans"
      className="relative w-full min-h-[400px] flex flex-col items-center justify-center gap-4 rounded-2xl border border-neutral-800 bg-neutral-950 p-6"
    >
      <Terminal className="h-10 w-10 text-neutral-500" aria-hidden="true" />
      <h2 className="text-xl font-bold text-neutral-100">Run your first scan to see your hero finding</h2>
      <p className="text-sm text-neutral-400">MetricGuard scans your repo for unbounded labels in seconds.</p>
      <pre className="mt-2 rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-3 font-mono text-sm text-emerald-400">metricguard scan .</pre>
    </div>
  );
}
