"use client";

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from "recharts";
import type { TeamSummary } from "@/lib/api";

interface Props {
  teams: TeamSummary[];
}

const BAR_COLORS = ["#ef4444", "#f97316", "#eab308", "#3b82f6", "#22c55e", "#8b5cf6"];

export function TeamLeaderboardChart({ teams }: Props) {
  const data = teams
    .filter(t => t.estimated_cost > 0)
    .sort((a, b) => b.estimated_cost - a.estimated_cost)
    .slice(0, 10);

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-[250px] text-muted-foreground text-sm">
        All teams are clean — no FinOps debt detected.
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={Math.max(250, data.length * 50)}>
      <BarChart data={data} layout="vertical" margin={{ left: 20 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(230, 30%, 14%)" horizontal={false} />
        <XAxis
          type="number"
          stroke="hsl(217, 20%, 52%)"
          fontSize={11}
          tickLine={false}
          tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
        />
        <YAxis
          type="category"
          dataKey="display_name"
          stroke="hsl(217, 20%, 52%)"
          fontSize={12}
          tickLine={false}
          width={130}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "hsl(230, 60%, 7%)",
            border: "1px solid hsl(230, 30%, 14%)",
            borderRadius: "8px",
            fontSize: "12px",
            boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
          }}
          formatter={(value: number) => [`$${value.toLocaleString()}/mo`, "Monthly Waste"]}
        />
        <Bar dataKey="estimated_cost" radius={[0, 6, 6, 0]} barSize={28}>
          {data.map((_, i) => (
            <Cell key={i} fill={BAR_COLORS[i % BAR_COLORS.length]} fillOpacity={0.85} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
