"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { ArrowUpRight, Shield } from "lucide-react";

interface Props {
  score: number; // 0-100
  trend: number; // e.g. +5
  label?: string;
}

export function SecurityScore({ score, trend, label = "Global Security Score" }: Props) {
  const [animatedScore, setAnimatedScore] = useState(0);

  useEffect(() => {
    const start = performance.now();
    function tick(now: number) {
      const elapsed = (now - start) / 1500;
      if (elapsed >= 1) {
        setAnimatedScore(score);
        return;
      }
      const t = 1 - Math.pow(1 - elapsed, 3);
      setAnimatedScore(Math.round(score * t));
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }, [score]);

  const radius = 80;
  const stroke = 10;
  const circumference = 2 * Math.PI * radius;
  const progress = (animatedScore / 100) * circumference;
  const offset = circumference - progress;

  // Color based on score
  const scoreColor =
    score >= 80 ? "stroke-severity-resolved" :
    score >= 60 ? "stroke-severity-medium" :
    score >= 40 ? "stroke-severity-high" :
    "stroke-severity-critical";

  const textColor =
    score >= 80 ? "text-severity-resolved" :
    score >= 60 ? "text-severity-medium" :
    score >= 40 ? "text-severity-high" :
    "text-severity-critical";

  const glowColor =
    score >= 80 ? "drop-shadow(0 0 20px rgba(52, 211, 153, 0.3))" :
    score >= 60 ? "drop-shadow(0 0 20px rgba(250, 204, 21, 0.3))" :
    score >= 40 ? "drop-shadow(0 0 20px rgba(251, 146, 60, 0.3))" :
    "drop-shadow(0 0 20px rgba(248, 113, 113, 0.3))";

  return (
    <div className="flex items-center gap-8">
      {/* Gauge — rank=59: role=meter so AT announces the score value
          alongside its min/max bounds. The SVG itself is purely visual
          (the SR uses the meter's aria-valuetext). */}
      <div
        className="relative"
        role="meter"
        aria-valuenow={score}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label}: ${score} out of 100`}
      >
        <svg
          width={200}
          height={200}
          viewBox={`0 0 ${(radius + stroke) * 2} ${(radius + stroke) * 2}`}
          className="-rotate-90"
          style={{ filter: glowColor }}
          aria-hidden="true"
        >
          {/* Background track */}
          <circle
            cx={radius + stroke}
            cy={radius + stroke}
            r={radius}
            fill="none"
            stroke="hsl(var(--border))"
            strokeWidth={stroke}
          />
          {/* Progress arc */}
          <motion.circle
            cx={radius + stroke}
            cy={radius + stroke}
            r={radius}
            fill="none"
            className={scoreColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 1.5, ease: [0.25, 0.4, 0.25, 1] }}
          />
          {/* Subtle inner glow track */}
          <circle
            cx={radius + stroke}
            cy={radius + stroke}
            r={radius - 15}
            fill="none"
            stroke="hsl(var(--border))"
            strokeWidth={1}
            opacity={0.3}
          />
        </svg>

        {/* Center content */}
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`text-5xl font-bold tabular-nums tracking-tight ${textColor}`}>
            {animatedScore}
          </span>
          <span className="text-xs text-muted-foreground mt-1">/ 100</span>
        </div>
      </div>

      {/* Details */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-primary" />
          <h3 className="text-lg font-semibold">{label}</h3>
        </div>
        <p className="text-sm text-muted-foreground max-w-[220px]">
          Calculated from open findings, severity distribution, and resolution velocity.
        </p>
        {trend !== 0 && (
          <motion.div
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 1.2 }}
            className="flex items-center gap-1"
          >
            <ArrowUpRight aria-hidden="true" className={`h-4 w-4 ${trend > 0 ? "text-severity-resolved" : "text-severity-critical rotate-90"}`} />
            <span className={`text-sm font-medium ${trend > 0 ? "text-severity-resolved" : "text-severity-critical"}`}>
              {trend > 0 ? "+" : ""}{trend}%
            </span>
            <span className="text-xs text-muted-foreground">since last scan</span>
          </motion.div>
        )}
      </div>
    </div>
  );
}
