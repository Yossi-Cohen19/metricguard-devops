export function CliBanner() {
  return (
    <div className="rounded-lg border border-cyan-400/30 bg-[#0b0f16] px-4 py-3 font-mono">
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-bold tracking-tight text-cyan-300">MG</span>
        <div className="leading-tight">
          <div className="text-sm font-bold text-foreground">MetricGuard Enterprise v1.0.0</div>
          <div className="text-[11px] text-muted-foreground">Shift-Left FinOps Scanner</div>
        </div>
      </div>
      <div className="mt-2 text-[11px] text-muted-foreground">
        22 DFA · 5 SSA · 22 languages · 2,063 rules
      </div>
    </div>
  );
}
