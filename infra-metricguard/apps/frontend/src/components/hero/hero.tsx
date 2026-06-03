import Link from "next/link";
import { ArrowRight, DollarSign, ExternalLink, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { HeroEmptyNoScans } from "./hero-empty-no-scans";
import { HeroAllClean } from "./hero-all-clean";
import { HeroXRay } from "./hero-x-ray.client";
import { HeroMoneyTicker } from "./hero-money-ticker.client";

export interface HeroFinding {
  id: string;
  file: string;
  line: number;
  language: string;
  ruleId: string;
  code: string;
  dangerVar: string;
  ssaTrace: string;
  monthlyCost: number;
  costMath: string;
  vendor: string;
}

export type HeroProps =
  | { variant: "happy"; finding: HeroFinding; totalFindings: number; demoMode: boolean; initialAtRiskDollars?: number }
  | { variant: "no-scans" }
  | { variant: "all-clean"; savedThisQuarter: number; lastScanRelative: string };

export function Hero(props: HeroProps) {
  if (props.variant === "no-scans") return <HeroEmptyNoScans />;
  if (props.variant === "all-clean")
    return <HeroAllClean savedThisQuarter={props.savedThisQuarter} lastScanRelative={props.lastScanRelative} />;

  const { finding, totalFindings } = props;
  return (
    <article
      data-hero-variant="happy"
      data-testid="hero-region"
      className="relative w-full min-h-[400px] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden"
    >
      {/* Floating money ticker chip — Spec §5.1 + Plan 4 Phase 1 Task 6.11.
          Click-through to /findings?at_risk=true so the chip is a real CTA,
          not just decoration. */}
      <Link
        href="/findings?at_risk=true"
        data-testid="hero-money-ticker-chip"
        className="absolute top-3 right-3 z-10 inline-flex items-center gap-2 rounded-full border border-neutral-800 bg-neutral-900/80 px-3 py-1.5 font-mono text-sm tabular-nums backdrop-blur hover:border-neutral-600"
      >
        <span className="text-[10px] uppercase tracking-widest text-white/60">
          At risk right now
        </span>
        <HeroMoneyTicker initialAtRiskDollars={props.initialAtRiskDollars ?? 12500} />
      </Link>
      <div
        data-hero-grid
        className="grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-6 p-6"
      >
        {/* LEFT — code panel */}
        <section aria-label="Hero finding code" className="flex flex-col gap-3 min-w-0">
          <div className="flex items-center gap-2 text-xs font-mono">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-neutral-300 truncate">{finding.file}:{finding.line}</span>
            <Badge variant="outline" className="text-[10px]">{finding.language}</Badge>
            <Badge variant="outline" className="text-[10px]">{finding.ruleId}</Badge>
          </div>
          <pre
            tabIndex={0}
            aria-label="Hero finding code snippet"
            className="flex-1 rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-3 font-mono text-sm leading-6 text-neutral-200 overflow-x-auto whitespace-pre focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
          >
            {highlightDangerVar(finding.code, finding.dangerVar)}
          </pre>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-amber-900/50 bg-amber-950/30 text-xs font-mono text-amber-200 self-start">
            <span className="text-amber-400">[SSA]</span>
            <span>{finding.ssaTrace}</span>
          </div>
        </section>

        {/* RIGHT — cost panel */}
        <aside aria-label="Hero finding cost" className="flex flex-col gap-3 items-end text-right">
          <span className="text-[10px] uppercase tracking-wider text-neutral-400">Projected Monthly Impact</span>
          <p className="flex items-baseline" aria-label={`Projected monthly impact ${finding.monthlyCost} dollars`}>
            <DollarSign aria-hidden="true" className="h-12 w-12 text-red-500" />
            <span className="font-black text-neutral-100 tabular-nums text-[84px] leading-none">
              {finding.monthlyCost.toLocaleString()}
            </span>
          </p>
          <p className="italic text-sm text-neutral-400">if shipped to production — {finding.vendor} tier</p>
          <p className="font-mono text-xs text-neutral-400">{finding.costMath}</p>
          <div className="flex items-center gap-2 mt-4">
            <Button asChild className="bg-neutral-100 text-neutral-950 hover:bg-white">
              <Link href={`/findings/${finding.id}`}>
                Open finding <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </Button>
            <Button variant="outline" size="icon" aria-label="Share to Canva (coming in Increment 6)" disabled>
              <Share2 className="h-4 w-4" />
            </Button>
          </div>
          <Link
            href="/findings"
            className="mt-2 inline-flex items-center gap-1 text-xs text-neutral-400 hover:text-neutral-200"
          >
            see all {totalFindings} <ExternalLink className="h-3 w-3" />
          </Link>
        </aside>
      </div>
      {/* Increment 5 cinematic-D zone: X-Ray panel. The live money ticker
          moved up to the floating top-right chip (Task 6.11). */}
      <div className="px-6 pb-6 -mt-2">
        <HeroXRay />
      </div>
    </article>
  );
}

// Splits the code at the dangerous variable so we can underline / colorize it.
// react-syntax-highlighter wiring lands in Increment 5 alongside GSAP scanlines.
function highlightDangerVar(code: string, dangerVar: string): React.ReactNode {
  const parts = code.split(dangerVar);
  return parts.flatMap((part, i) =>
    i < parts.length - 1
      ? [
          part,
          <span
            key={`d-${i}`}
            className="bg-gradient-to-r from-red-500/20 to-transparent text-amber-300 underline decoration-red-500 decoration-2 underline-offset-2"
          >
            {dangerVar}
          </span>,
        ]
      : [part],
  );
}
