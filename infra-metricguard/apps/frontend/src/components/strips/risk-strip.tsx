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
  const hasOpenWaste = p.activeFindings > 0;

  return (
    <div
      data-testid="risk-strip"
      className="relative grid h-auto grid-cols-2 overflow-hidden rounded-xl border border-border/80 bg-card/70 shadow-[0_18px_70px_rgba(15,23,42,0.18)] backdrop-blur md:h-[80px] md:grid-cols-4 md:divide-x md:divide-y-0 md:divide-border/70"
    >
      {hasOpenWaste && (
        <div
          aria-hidden="true"
          data-risk-strip-gradient="open-waste"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,hsl(164_75%_44%/0.12),transparent_36%,hsl(217_91%_60%/0.08)_70%,transparent)]"
        />
      )}
      <div className="relative flex items-center gap-3 border-b border-border/70 px-4 py-3 md:border-b-0">
        <span className={`text-3xl font-black ${GRADE_COLOR[p.grade]}`}>{p.grade}</span>
        <div className="flex flex-col">
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Portfolio Risk Grade</span>
          <Delta value={p.gradeDelta} />
        </div>
      </div>
      <div className="relative flex flex-col justify-center border-b border-border/70 px-4 py-3 md:border-b-0">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Policy Gate</span>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold text-neutral-100 tabular-nums">{Math.round(p.policyPassRate * 100)}%</span>
          <Delta value={Math.round(p.policyPassDelta * 100)} suffix="%" />
        </div>
      </div>
      <div className="relative flex flex-col justify-center px-4 py-3">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Waste Avoided</span>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold text-emerald-400 tabular-nums">${p.savedThisQuarter.toLocaleString()}</span>
          <span data-mg-delta className="font-mono text-xs text-neutral-400">{p.shippedFixes} fixes</span>
        </div>
      </div>
      <div className="relative flex flex-col justify-center px-4 py-3">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Open Risk Items</span>
        <div className="flex items-baseline gap-2 mt-0.5">
          <span className="text-xl font-bold text-neutral-100 tabular-nums">{p.activeFindings}</span>
          <Delta value={p.activeFindingsDelta} />
        </div>
      </div>
    </div>
  );
}
