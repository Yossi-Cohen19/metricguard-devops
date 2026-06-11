'use client';

import {
  CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

export type FindingsTrendPoint = { date: string; open: number; resolved: number };
export type FindingsTrendAnnotation = { date: string; label: string };

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function FindingsTrend({
  data,
  annotations = [],
}: {
  data: FindingsTrendPoint[];
  annotations?: FindingsTrendAnnotation[];
}) {
  const isQuiet = data.length === 0 || data.every((p) => p.open === 0 && p.resolved === 0);

  return (
    <figure className="relative h-80 w-full" aria-label="Findings trend — open vs resolved over time">
      <div
        role="img"
        aria-label="Findings trend line chart"
        className={isQuiet ? 'h-full w-full opacity-45' : 'h-full w-full'}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 16, right: 24, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="date" tickFormatter={fmtDay} tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} width={40} />
            <Tooltip labelFormatter={fmtDay} />
            <Legend />
            <Line type="monotone" dataKey="open" name="Open" stroke="hsl(var(--mg-danger))" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="resolved" name="Resolved" stroke="hsl(var(--mg-success))" strokeWidth={2} dot={false} />
            {annotations.map((a) => (
              <ReferenceLine
                key={a.date}
                x={a.date}
                stroke="hsl(var(--muted-foreground))"
                strokeDasharray="4 4"
                label={{ value: a.label, position: 'top', fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {isQuiet && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm backdrop-blur">
          <p className="font-medium text-foreground">No remediation backlog trend yet.</p>
          <p className="mt-1 text-xs text-muted-foreground">Open and resolved counts will separate as scans create work for owners.</p>
        </div>
      )}
      {annotations.length > 0 && (
        <ul className="sr-only">
          {annotations.map((a) => <li key={a.date}>{fmtDay(a.date)}: {a.label}</li>)}
        </ul>
      )}
    </figure>
  );
}
