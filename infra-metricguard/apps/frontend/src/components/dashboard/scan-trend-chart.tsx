"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";

interface TrendPoint {
  date: string;
  issues: number;
  resolved: number;
}

export function ScanTrendChart({ data }: { data: TrendPoint[] }) {
  return (
    <figure aria-label="Scan trend over time" className="m-0">
      <div role="img">
        <ResponsiveContainer width="100%" height={300}>
          <AreaChart data={data}>
        <defs>
          <linearGradient id="issuesGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="resolvedGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(217, 33%, 17%)" />
        <XAxis dataKey="date" stroke="hsl(215, 20%, 65%)" fontSize={12} />
        <YAxis stroke="hsl(215, 20%, 65%)" fontSize={12} />
        <Tooltip
          contentStyle={{
            backgroundColor: "hsl(222, 47%, 11%)",
            border: "1px solid hsl(217, 33%, 17%)",
            borderRadius: "8px",
            fontSize: "13px",
          }}
        />
        <Legend />
        <Area
          type="monotone"
          dataKey="issues"
          stroke="#ef4444"
          fill="url(#issuesGradient)"
          strokeWidth={2}
          name="Open Issues"
        />
        <Area
          type="monotone"
          dataKey="resolved"
          stroke="#22c55e"
          fill="url(#resolvedGradient)"
          strokeWidth={2}
          name="Resolved"
        />
        </AreaChart>
      </ResponsiveContainer>
      </div>
      {/* rank=59: sr-only table mirror so AT users get the numbers. */}
      <table className="sr-only">
        <caption>Findings issues vs resolved by date</caption>
        <thead>
          <tr><th>Date</th><th>Issues</th><th>Resolved</th></tr>
        </thead>
        <tbody>
          {data.map((p) => (
            <tr key={p.date}>
              <td>{p.date}</td>
              <td>{p.issues}</td>
              <td>{p.resolved}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
