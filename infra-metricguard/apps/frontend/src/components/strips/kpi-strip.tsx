export interface KpiStripProps {
  totalScans: number;
  openFindings: number;
  resolved: number;
  teams: number;
  suppressed: number;
  deltas: {
    scans: string;
    open: string;
    resolved: string;
    teams: string;
    suppressed: string;
  };
}

function Cell({ title, value, delta }: { title: string; value: number; delta: string }) {
  return (
    <div
      data-kpi-card
      className="flex flex-col gap-1 rounded-xl border border-neutral-800 bg-neutral-950 p-4"
    >
      <span className="text-[10px] uppercase tracking-wider text-neutral-400">{title}</span>
      <span data-mg-kpi-value className="text-2xl font-bold text-neutral-100 tabular-nums">{value.toLocaleString()}</span>
      <span className="font-mono text-[11px] text-neutral-400">{delta}</span>
    </div>
  );
}

export function KpiStrip(p: KpiStripProps) {
  return (
    <div
      data-testid="kpi-strip"
      className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3"
    >
      <Cell title="Total Scans" value={p.totalScans} delta={p.deltas.scans} />
      <Cell title="Open Findings" value={p.openFindings} delta={p.deltas.open} />
      <Cell title="Resolved" value={p.resolved} delta={p.deltas.resolved} />
      <Cell title="Teams" value={p.teams} delta={p.deltas.teams} />
      <Cell title="Suppressed" value={p.suppressed} delta={p.deltas.suppressed} />
    </div>
  );
}
