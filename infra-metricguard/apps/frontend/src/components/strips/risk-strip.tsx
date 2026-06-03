import { ArrowDown, ArrowUp, Minus } from "lucide-react";

export interface RiskStripProps {
  grade: "A" | "B" | "C" | "D" | "F";
  gradeDelta: number;
  policyPassRate: number;
  policyPassDelta: number;
  savedThisQuarter: number;
  shippedFixes: number;
  activeFindings: number;
  activeFindingsDelta: number;
}

const GRADE_COLOR: Record<RiskStripProps["grade"], string> = {
  A: "text-emerald-400",
  B: "text-lime-400",
  C: "text-amber-400",
  D: "text-orange-400",
  F: "text-red-500",
};

function Delta({ value, suffix = "" }: { value: number; suffix?: string }) {
  const Icon = value > 0 ? ArrowUp : value < 0 ? ArrowDown : Minus;
  const tone = value > 0 ? "text-emerald-400" : value < 0 ? "text-red-400" : "text-neutral-400";
  const sign = value > 0 ? "+" : value < 0 ? "" : "±";
  return (
    <span data-mg-delta className={`inline-flex items-center gap-1 font-mono text-xs ${tone}`}>
      <Icon className="h-3 w-3" />
      {sign}{Math.abs(value).toLocaleString()}{suffix}
    </span>
  );
}

export function RiskStrip(p: RiskStripProps) {
  return (
    <div
      data-testid="risk-strip"
      className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-neutral-800 border border-neutral-800 bg-neutral-950 rounded-xl h-auto md:h-[80px] overflow-hidden"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span className={`text-3xl font-black ${GRADE_COLOR[p.grade]}`}>{p.grade}</span>
        <div className="flex flex-col">
          <span className="text-[10px] uppercase tracking-wider text-neutral-400">Risk Grade</span>
          <Delta value={p.gradeDelta} />
        </div>
      </div>
      <div className="flex flex-col justify-center px-4 py-3">
        <span className="text-[10px] uppercase tracking-wider text-neutral-400">Policy Pass Rate</span>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold text-neutral-100 tabular-nums">{Math.round(p.policyPassRate * 100)}%</span>
          <Delta value={Math.round(p.policyPassDelta * 100)} suffix="%" />
        </div>
      </div>
      <div className="flex flex-col justify-center px-4 py-3">
        <span className="text-[10px] uppercase tracking-wider text-neutral-400">Saved This Quarter</span>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold text-emerald-400 tabular-nums">${p.savedThisQuarter.toLocaleString()}</span>
          <span data-mg-delta className="font-mono text-xs text-neutral-400">{p.shippedFixes} fixes</span>
        </div>
      </div>
      <div className="flex flex-col justify-center px-4 py-3">
        <span className="text-[10px] uppercase tracking-wider text-neutral-400">Active Findings</span>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold text-neutral-100 tabular-nums">{p.activeFindings}</span>
          <Delta value={p.activeFindingsDelta} />
        </div>
      </div>
    </div>
  );
}
