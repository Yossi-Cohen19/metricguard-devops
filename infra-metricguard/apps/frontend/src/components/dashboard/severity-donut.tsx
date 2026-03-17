"use client";

import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from "recharts";

interface SeverityData {
  name: string;
  value: number;
  color: string;
}

const SEVERITY_DATA: SeverityData[] = [
  { name: "Critical", value: 8, color: "#ef4444" },
  { name: "High", value: 15, color: "#f97316" },
  { name: "Medium", value: 12, color: "#eab308" },
  { name: "Low", value: 6, color: "#3b82f6" },
];

export function SeverityDonut() {
  const total = SEVERITY_DATA.reduce((sum, d) => sum + d.value, 0);

  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={260}>
        <PieChart>
          <Pie
            data={SEVERITY_DATA}
            cx="50%"
            cy="50%"
            innerRadius={70}
            outerRadius={100}
            paddingAngle={3}
            dataKey="value"
            strokeWidth={0}
          >
            {SEVERITY_DATA.map((entry) => (
              <Cell key={entry.name} fill={entry.color} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{
              backgroundColor: "hsl(224, 71%, 4%)",
              border: "1px solid hsl(216, 34%, 17%)",
              borderRadius: "8px",
              fontSize: "13px",
              color: "hsl(213, 31%, 91%)",
            }}
            formatter={(value: number, name: string) => [`${value} findings`, name]}
          />
          <Legend
            verticalAlign="bottom"
            height={36}
            formatter={(value: string) => (
              <span style={{ color: "hsl(215, 20%, 55%)", fontSize: "12px" }}>{value}</span>
            )}
          />
        </PieChart>
      </ResponsiveContainer>
      {/* Center label */}
      <div className="absolute inset-0 flex items-center justify-center" style={{ marginBottom: 36 }}>
        <div className="text-center">
          <p className="text-3xl font-bold">{total}</p>
          <p className="text-xs text-muted-foreground">Total</p>
        </div>
      </div>
    </div>
  );
}
