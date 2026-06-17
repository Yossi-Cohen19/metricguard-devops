import { CountUpValue } from "./count-up-value.client";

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
      className="relative flex min-h-[88px] flex-col gap-1 overflow-hidden rounded-xl border border-border/75 bg-card/70 p-4 shadow-[0_14px_50px_rgba(15,23,42,0.16)] backdrop-blur"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/45 to-transparent"
      />
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{title}</span>
      <span data-mg-kpi-value className="text-2xl font-bold text-foreground tabular-nums"><CountUpValue value={value} /></span>
      <span className="min-h-[14px] font-mono text-[11px] text-muted-foreground">{delta}</span>
    </div>
  );
}

export function KpiStrip(p: KpiStripProps) {
  return (
    <div
      data-testid="kpi-strip"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
    >
      <Cell title="Uploaded Scans" value={p.totalScans} delta={p.deltas.scans} />
      <Cell title="Open Risk Items" value={p.openFindings} delta={p.deltas.open} />
      <Cell title="Resolved Fixes" value={p.resolved} delta={p.deltas.resolved} />
      <Cell title="Owner Teams" value={p.teams} delta={p.deltas.teams} />
      <Cell title="Suppressed Debt" value={p.suppressed} delta={p.deltas.suppressed} />
    </div>
  );
}
