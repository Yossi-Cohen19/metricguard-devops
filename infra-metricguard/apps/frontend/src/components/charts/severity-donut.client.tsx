'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

export type SeverityCounts = { critical: number; high: number; medium: number; low: number };

const COLORS = {
  critical: 'hsl(var(--mg-severity-critical))',
  high: 'hsl(var(--mg-severity-high))',
  medium: 'hsl(var(--mg-severity-medium))',
  low: 'hsl(var(--mg-severity-low))',
} as const;

export function SeverityDonut({ data }: { data: SeverityCounts }) {
  const slices = [
    { name: 'Critical', value: data.critical, key: 'critical' as const },
    { name: 'High', value: data.high, key: 'high' as const },
    { name: 'Medium', value: data.medium, key: 'medium' as const },
    { name: 'Low', value: data.low, key: 'low' as const },
  ];
  const total = slices.reduce((s, x) => s + x.value, 0);

  if (total === 0) {
    return (
      <figure className="relative flex h-72 w-full flex-col items-center justify-center rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-5 text-center" aria-label="Findings by severity: 0 total">
        <p className="text-sm font-semibold text-emerald-200">No severity backlog</p>
        <p className="mt-2 max-w-xs text-xs leading-relaxed text-muted-foreground">
          Uploaded scans have no open critical, high, medium, or low findings.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 text-[10px] uppercase tracking-wider text-muted-foreground sm:grid-cols-4">
          {slices.map((s) => (
            <span key={s.key} className="rounded-full border border-border/70 bg-background/40 px-2.5 py-1">
              {s.name} 0
            </span>
          ))}
        </div>
        <ul className="sr-only">
          {slices.map((s) => <li key={s.key}>{s.name}: {s.value}</li>)}
        </ul>
      </figure>
    );
  }

  return (
    <figure className="relative w-full h-72" aria-label={`Findings by severity: ${total} total`}>
      <div role="img" aria-label="Severity donut chart" className="h-full w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={slices} dataKey="value" innerRadius={60} outerRadius={90} paddingAngle={2} stroke="none">
              {slices.map((s) => <Cell key={s.key} fill={COLORS[s.key]} />)}
            </Pie>
            <Tooltip formatter={(v: number, n: string) => [`${v}`, n]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div className="text-3xl font-semibold tabular-nums">{total}</div>
        <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Findings</div>
      </div>
      <ul className="sr-only">
        {slices.map((s) => <li key={s.key}>{s.name}: {s.value}</li>)}
      </ul>
    </figure>
  );
}
