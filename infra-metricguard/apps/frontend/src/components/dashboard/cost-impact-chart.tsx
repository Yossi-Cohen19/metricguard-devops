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
import type { TimelinePoint } from "@/lib/api";

interface Props {
  data?: TimelinePoint[];
}

const DEMO_DATA = [
  { date: "Mar 1", total_cost: 3200, open_findings: 18, resolved_findings: 5, suppressed_count: 2 },
  { date: "Mar 5", total_cost: 3450, open_findings: 21, resolved_findings: 8, suppressed_count: 3 },
  { date: "Mar 8", total_cost: 3800, open_findings: 24, resolved_findings: 12, suppressed_count: 4 },
  { date: "Mar 10", total_cost: 3600, open_findings: 22, resolved_findings: 16, suppressed_count: 5 },
  { date: "Mar 12", total_cost: 4100, open_findings: 26, resolved_findings: 20, suppressed_count: 5 },
  { date: "Mar 14", total_cost: 4280, open_findings: 25, resolved_findings: 24, suppressed_count: 6 },
  { date: "Mar 17", total_cost: 4280, open_findings: 23, resolved_findings: 28, suppressed_count: 6 },
];

export function CostImpactChart({ data }: Props) {
  const chartData = data && data.length > 0
    ? data.map(d => ({ ...d, date: d.date.slice(5) })) // "2026-03-27" → "03-27"
    : DEMO_DATA;

  return (
    <figure
      role="img"
      aria-labelledby="cost-impact-caption"
      aria-describedby="cost-impact-summary"
      className="m-0"
    >
      <figcaption id="cost-impact-caption" className="sr-only">
        Cost impact over time: open findings cost vs resolved findings savings.
      </figcaption>
      <div id="cost-impact-summary" className="sr-only">
        {chartData.length} data points showing waste and recovered cost per date.
      </div>
      <ResponsiveContainer width="100%" height={280}>
      <AreaChart data={chartData}>
        <defs>
          <linearGradient id="wasteGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#ef4444" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="resolvedGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#22c55e" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(230, 30%, 14%)" />
        <XAxis dataKey="date" stroke="hsl(217, 20%, 52%)" fontSize={11} tickLine={false} />
        <YAxis
          stroke="hsl(217, 20%, 52%)"
          fontSize={11}
          tickLine={false}
          tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "hsl(230, 60%, 7%)",
            border: "1px solid hsl(230, 30%, 14%)",
            borderRadius: "8px",
            fontSize: "12px",
            boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
          }}
          formatter={(value: number, name: string) => [
            name === "total_cost" ? `$${value.toLocaleString()}/mo` : `${value}`,
            name === "total_cost" ? "Active Waste" : name === "resolved_findings" ? "Resolved" : "Open",
          ]}
        />
        <Legend
          verticalAlign="top"
          height={36}
          formatter={(value: string) => {
            const labels: Record<string, string> = {
              total_cost: "Active Waste",
              resolved_findings: "Resolved Findings",
            };
            return <span style={{ color: "hsl(217, 20%, 52%)", fontSize: "11px" }}>{labels[value] || value}</span>;
          }}
        />
        <Area type="monotone" dataKey="total_cost" stroke="#ef4444" fill="url(#wasteGrad)" strokeWidth={2} />
        <Area type="monotone" dataKey="resolved_findings" stroke="#22c55e" fill="url(#resolvedGrad)" strokeWidth={2} />
      </AreaChart>
      </ResponsiveContainer>
      <table className="sr-only">
        <caption>Cost impact by date</caption>
        <thead>
          <tr><th>Date</th><th>Total cost</th><th>Open</th><th>Resolved</th></tr>
        </thead>
        <tbody>
          {chartData.map((d) => (
            <tr key={d.date}>
              <td>{d.date}</td>
              <td>${d.total_cost.toLocaleString('en-US')}</td>
              <td>{d.open_findings}</td>
              <td>{d.resolved_findings}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
