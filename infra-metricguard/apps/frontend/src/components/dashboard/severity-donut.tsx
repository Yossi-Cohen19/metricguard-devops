"use client";

import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from "recharts";

interface SeverityData {
  name: string;
  value: number;
  color: string;
}

interface Props {
  critical?: number;
  high?: number;
  medium?: number;
  low?: number;
}

export function SeverityDonut({ critical = 8, high = 15, medium = 12, low = 6 }: Props) {
  const data: SeverityData[] = [
    { name: "Critical", value: critical, color: "#ef4444" },
    { name: "High", value: high, color: "#f97316" },
    { name: "Medium", value: medium, color: "#eab308" },
    { name: "Low", value: low, color: "#3b82f6" },
  ].filter(d => d.value > 0);

  const total = data.reduce((sum, d) => sum + d.value, 0);

  return (
    <figure aria-label={`Severity breakdown — ${total} findings total`} className="m-0">
      <div role="img" className="relative">
        <ResponsiveContainer width="100%" height={260}>
        <PieChart>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            innerRadius={70}
            outerRadius={100}
            paddingAngle={3}
            dataKey="value"
            strokeWidth={0}
          >
            {data.map((entry) => (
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
      <div className="absolute inset-0 flex items-center justify-center" style={{ marginBottom: 36 }}>
        <div className="text-center">
          <p className="text-3xl font-bold">{total}</p>
          <p className="text-xs text-muted-foreground">Total</p>
        </div>
      </div>
      </div>
      {/* rank=59: sr-only slice mirror so AT users get the actual numbers. */}
      <ul className="sr-only">
        {data.map((d) => (
          <li key={d.name}>{d.name}: {d.value}</li>
        ))}
      </ul>
    </figure>
  );
}
