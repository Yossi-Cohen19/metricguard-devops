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
  return (
    <figure className="w-full h-80" aria-label="Findings trend — open vs resolved over time">
      <div role="img" aria-label="Findings trend line chart" className="h-full w-full">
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
      {annotations.length > 0 && (
        <ul className="sr-only">
          {annotations.map((a) => <li key={a.date}>{fmtDay(a.date)}: {a.label}</li>)}
        </ul>
      )}
    </figure>
  );
}
