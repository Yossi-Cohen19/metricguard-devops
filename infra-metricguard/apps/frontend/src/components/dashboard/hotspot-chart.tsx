"use client";

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";

interface HotspotData {
  repository: string;
  critical_count: number;
  high_count: number;
  estimated_cost: number;
}

const SEVERITY_COLORS = {
  critical: "#ef4444",
  high: "#f97316",
};

export function HotspotChart({ data }: { data: HotspotData[] }) {
  // Truncate repo names for readability
  const chartData = data.map((d) => ({
    ...d,
    name: d.repository.split("/").pop() || d.repository,
  }));

  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={chartData} layout="vertical" margin={{ left: 20 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(217, 33%, 17%)" horizontal={false} />
        <XAxis type="number" stroke="hsl(215, 20%, 65%)" fontSize={12} />
        <YAxis
          dataKey="name"
          type="category"
          width={120}
          stroke="hsl(215, 20%, 65%)"
          fontSize={11}
          tick={{ fill: "hsl(215, 20%, 65%)" }}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "hsl(222, 47%, 11%)",
            border: "1px solid hsl(217, 33%, 17%)",
            borderRadius: "8px",
            fontSize: "13px",
          }}
          formatter={(value: number, name: string) => [
            name === "estimated_cost" ? `$${value.toLocaleString()}/mo` : value,
            name === "critical_count" ? "Critical" : name === "high_count" ? "High" : "Est. Cost",
          ]}
        />
        <Bar dataKey="critical_count" stackId="severity" name="Critical" fill={SEVERITY_COLORS.critical} radius={[0, 0, 0, 0]} />
        <Bar dataKey="high_count" stackId="severity" name="High" fill={SEVERITY_COLORS.high} radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
