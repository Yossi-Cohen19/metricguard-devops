"use client";

import { useEffect, useRef, useState } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList,
} from "recharts";
import type { BenchmarkSample } from "@/app/(public)/docs/_data/benchmark";
import { cn } from "@/lib/utils";

type Props = {
  samples: BenchmarkSample[];
  caption: string;
};

export function BenchmarkChart({ samples, caption }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [entered, setEntered] = useState(false);

  // Cinematic-D: trigger the entrance only the first time the chart scrolls into view.
  // prefers-reduced-motion collapses the duration to 0 (skipped via CSS).
  useEffect(() => {
    const el = ref.current;
    if (!el || entered) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setEntered(true);
          io.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [entered]);

  return (
    <figure
      ref={ref}
      role="img"
      aria-label="Benchmark: MetricGuard scan time vs source size across 5 OSS repos"
      className={cn(
        "rounded-2xl border border-border/50 bg-card/40 p-5",
        "motion-safe:transition-[box-shadow,transform] motion-safe:duration-300 motion-safe:ease-in-out",
        entered && "motion-safe:shadow-[0_0_24px_-4px_var(--mg-danger-glow)] motion-safe:translate-y-0",
        !entered && "motion-safe:translate-y-2 motion-safe:opacity-90"
      )}
    >
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={samples} layout="vertical" margin={{ top: 8, right: 32, bottom: 8, left: 16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.4)" horizontal={false} />
          <XAxis type="number" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} unit="s" />
          <YAxis type="category" dataKey="repo" tick={{ fontSize: 12, fill: "hsl(var(--foreground))" }} width={110} />
          <Tooltip
            cursor={{ fill: "hsl(var(--muted) / 0.3)" }}
            contentStyle={{ background: "#0a0e14", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
            formatter={(v: number, _name, ctx) => [`${v}s on ${(ctx.payload as BenchmarkSample).locKloc} KLOC`, "Scan time"]}
          />
          <Bar dataKey="scanSeconds" fill="var(--mg-danger, #ef4444)" radius={[0, 4, 4, 0]}>
            <LabelList dataKey="scanSeconds" position="right" formatter={(v: number) => `${v}s`} style={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <figcaption className="mt-3 text-[11px] text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}
