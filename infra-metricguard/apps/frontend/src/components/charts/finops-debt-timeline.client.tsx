'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export type FinopsDebtPoint = { date: string; active: number; resolved: number };

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;
const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function FinopsDebtTimeline({ data }: { data: FinopsDebtPoint[] }) {
  const isQuiet = data.length === 0 || data.every((p) => p.active === 0 && p.resolved === 0);

  return (
    <figure className="relative h-72 w-full" aria-label="FinOps Debt Timeline — 30 day window">
      <div
        role="img"
        aria-label="FinOps Debt Timeline area chart"
        className={isQuiet ? 'h-full w-full opacity-45' : 'h-full w-full'}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="mg-active-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(var(--mg-danger))" stopOpacity={0.55} />
                <stop offset="95%" stopColor="hsl(var(--mg-danger))" stopOpacity={0.05} />
              </linearGradient>
              <linearGradient id="mg-resolved-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(var(--mg-success))" stopOpacity={0.45} />
                <stop offset="95%" stopColor="hsl(var(--mg-success))" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis
              dataKey="date"
              tickFormatter={fmtDay}
              tick={{ fontSize: 11 }}
              interval="preserveStartEnd"
            />
            <YAxis tickFormatter={fmtUsd} tick={{ fontSize: 11 }} width={60} />
            <Tooltip
              formatter={
                ((v: number, k: string) => [
                  fmtUsd(v),
                  k === 'active' ? 'Active waste' : 'Resolved',
                ]) as unknown as React.ComponentProps<typeof Tooltip>['formatter']
              }
              labelFormatter={fmtDay}
            />
            <Area
              type="monotone"
              dataKey="resolved"
              stroke="hsl(var(--mg-success))"
              fill="url(#mg-resolved-fill)"
              strokeWidth={2}
            />
            <Area
              type="monotone"
              dataKey="active"
              stroke="hsl(var(--mg-danger))"
              fill="url(#mg-active-fill)"
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {isQuiet && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-sm shadow-[0_18px_60px_rgba(16,185,129,0.08)] backdrop-blur">
          <p className="font-medium text-emerald-200">No active waste trend in the current scan set.</p>
          <p className="mt-1 text-xs text-muted-foreground">Keep CI uploads running so new cost drift appears here first.</p>
        </div>
      )}
      <table className="sr-only">
        <caption>FinOps debt by day</caption>
        <thead>
          <tr>
            <th>Date</th>
            <th>Active waste</th>
            <th>Resolved</th>
          </tr>
        </thead>
        <tbody>
          {data.map((p) => (
            <tr key={p.date}>
              <td>{fmtDay(p.date)}</td>
              <td>{fmtUsd(p.active)}</td>
              <td>{fmtUsd(p.resolved)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
