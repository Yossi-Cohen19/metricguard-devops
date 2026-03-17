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

const data = [
  { day: "Mar 1", waste: 3200, resolved: 800, projected: 4100 },
  { day: "Mar 5", waste: 3450, resolved: 920, projected: 4300 },
  { day: "Mar 8", waste: 3800, resolved: 1100, projected: 4600 },
  { day: "Mar 10", waste: 3600, resolved: 1300, projected: 4400 },
  { day: "Mar 12", waste: 4100, resolved: 1450, projected: 5000 },
  { day: "Mar 14", waste: 4280, resolved: 1620, projected: 5200 },
  { day: "Mar 17", waste: 4280, resolved: 1740, projected: 5100 },
];

export function CostImpactChart() {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <AreaChart data={data}>
        <defs>
          <linearGradient id="wasteGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#ef4444" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="resolvedGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#22c55e" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="projectedGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#6366f1" stopOpacity={0.15} />
            <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(230, 30%, 14%)" />
        <XAxis dataKey="day" stroke="hsl(217, 20%, 52%)" fontSize={11} tickLine={false} />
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
            `$${value.toLocaleString()}/mo`,
            name === "waste" ? "Active Waste" : name === "resolved" ? "Savings" : "Projected",
          ]}
        />
        <Legend
          verticalAlign="top"
          height={36}
          formatter={(value: string) => {
            const labels: Record<string, string> = {
              waste: "Active Waste",
              resolved: "Savings Achieved",
              projected: "Projected (no action)",
            };
            return <span style={{ color: "hsl(217, 20%, 52%)", fontSize: "11px" }}>{labels[value] || value}</span>;
          }}
        />
        <Area type="monotone" dataKey="projected" stroke="#6366f1" fill="url(#projectedGrad)" strokeWidth={1.5} strokeDasharray="4 4" />
        <Area type="monotone" dataKey="waste" stroke="#ef4444" fill="url(#wasteGrad)" strokeWidth={2} />
        <Area type="monotone" dataKey="resolved" stroke="#22c55e" fill="url(#resolvedGrad)" strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
