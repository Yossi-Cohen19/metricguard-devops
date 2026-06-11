import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { HeroEmptyNoScans } from "./hero-empty-no-scans";
import { HeroAllClean } from "./hero-all-clean";
import { HeroMoneyTicker } from "./hero-money-ticker.client";
import { HeroCodePanel } from "./hero-code-panel.client";
import { HeroDollarGlow } from "./hero-dollar-glow.client";
import { HeroBeam } from "./hero-beam.client";
import { HeroCanvaShare } from "./hero-canva-share.client";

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
  | {
      variant: "happy";
      finding: HeroFinding;
      totalFindings: number;
      demoMode: boolean;
      initialAtRiskDollars?: number;
      /**
       * Plan 4 Phase 3 Inc 13 Task 13.1 — when true, overlay a "DEMO DATA"
       * ribbon on the happy-variant X-Ray. Used by `_hero-data.tsx` when
       * `findings.length === 0` and we route the empty branch to a synthetic
       * `SYNTHETIC_HERO_FINDING` so the moat hero ALWAYS renders.
       *
       * Real findings render WITHOUT the ribbon (default false).
       */
      demoData?: boolean;
    }
  | { variant: "no-scans" }
  | {
      variant: "all-clean";
      savedThisQuarter: number;
      lastScanRelative: string;
      totalScans?: number;
      resolvedFindings?: number;
      policyPassRate?: number;
    };

export function Hero(props: HeroProps) {
  if (props.variant === "no-scans") return <HeroEmptyNoScans />;
  if (props.variant === "all-clean")
    return (
      <HeroAllClean
        savedThisQuarter={props.savedThisQuarter}
        lastScanRelative={props.lastScanRelative}
        totalScans={props.totalScans}
        resolvedFindings={props.resolvedFindings}
        policyPassRate={props.policyPassRate}
      />
    );

  const { finding, totalFindings, demoMode } = props;
  const showDemoRibbon = props.demoData === true;
  return (
    <article
      data-hero-variant="happy"
      data-testid="hero-region"
      className="relative w-full min-h-[400px] rounded-2xl border border-neutral-800 bg-neutral-950 overflow-hidden"
    >
      {/* Plan 4 Phase 3 Inc 13 Task 13.1 — DEMO DATA ribbon, top-right.
          Renders only when the happy variant is showing the synthetic
          SYNTHETIC_HERO_FINDING (i.e. there were zero real findings and
          `_hero-data.tsx` routed the empty branch here instead of to the
          all-clean variant). Positioned just under the money-ticker chip
          so the chip stays the primary affordance for real findings. */}
      {showDemoRibbon && (
        <span
          data-testid="hero-demo-data-ribbon"
          aria-label="Demo data — no real findings to display"
          className="absolute top-12 right-3 z-10 inline-flex items-center rounded-full border border-[hsl(var(--mg-info)/0.4)] bg-[hsl(var(--mg-info)/0.15)] px-2 py-0.5 font-mono text-[11px] uppercase tracking-widest text-[hsl(var(--mg-info))] backdrop-blur"
        >
          DEMO DATA
        </span>
      )}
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
        className="relative grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-6 p-6"
      >
        {/* Plan 4 Phase 2 Task 6.8 (GAP 6) — connecting red SVG beam from
            the danger-var token (HeroCodePanel) to the cost amount
            (HeroDollarGlow wrapper below). Mounted as the first child of
            the relative grid so its absolute-inset-0 SVG fills the grid
            and getBoundingClientRect math is grid-relative. */}
        <HeroBeam />
        {/* LEFT — code panel */}
        <section aria-label="Hero finding code" className="flex flex-col gap-3 min-w-0">
          <div className="flex items-center gap-2 text-xs font-mono">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-neutral-300 truncate">{finding.file}:{finding.line}</span>
            <Badge variant="outline" className="text-[10px]">{finding.language}</Badge>
            <Badge variant="outline" className="text-[10px]">{finding.ruleId}</Badge>
          </div>
          <div
            tabIndex={0}
            aria-label="Hero finding code snippet"
            className="flex-1 rounded-lg border border-neutral-800 bg-neutral-900 px-4 py-3 font-mono text-sm leading-6 text-neutral-200 overflow-x-auto whitespace-pre focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
          >
            <HeroCodePanel
              code={finding.code}
              language={finding.language ?? "go"}
              dangerVar={finding.dangerVar}
            />
          </div>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-amber-900/50 bg-amber-950/30 text-xs font-mono text-amber-200 self-start">
            <span className="text-amber-400">[SSA]</span>
            <span>{finding.ssaTrace}</span>
          </div>
        </section>

        {/* RIGHT — cost panel */}
        <aside aria-label="Hero finding cost" className="flex flex-col gap-3 items-end text-right">
          <span className="text-[10px] uppercase tracking-wider text-neutral-400">Projected Monthly Impact</span>
          <p className="flex items-baseline" aria-label={`Projected monthly impact ${finding.monthlyCost} dollars`}>
            {/* Plan 4 Phase 2 Task 6.7 (GAP 7) — multi-layer neon-red glow
                + GSAP sine-pulse on the danger-dollar. Replaces the prior
                plain DollarSign+span pair; rendered only in the happy
                (populated) variant.

                Plan 4 Phase 2 Task 6.8 (GAP 6) — `data-cost-anchor` is the
                terminal anchor for the connecting red beam drawn by
                <HeroBeam/>. Beam starts at the highlighted danger-var token
                in HeroCodePanel and ends at this wrapper's left edge. */}
            <span data-cost-anchor>
              <HeroDollarGlow amount={finding.monthlyCost} />
            </span>
          </p>
          <p className="italic text-sm text-neutral-400">if shipped to production — {finding.vendor} tier</p>
          {/* Plan 4 Phase 3 Inc 6 Task 6.12 (GAP 13) — cost-math at text-sm,
              "users" wording (set in _hero-data.tsx), and hidden entirely
              when the impact rounds to $0 so we never render the confusing
              "0.0M users × $0.006 = $0" line. */}
          {finding.monthlyCost > 0 && (
            <p
              data-testid="hero-cost-math"
              className="font-mono text-sm text-neutral-400"
            >
              {finding.costMath}
            </p>
          )}
          <div className="flex items-center gap-2 mt-4">
            <Button asChild className="bg-neutral-100 text-neutral-950 hover:bg-white">
              <Link href={`/findings/${finding.id}`}>
                Open finding <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </Button>
            {/* Plan 4 Phase 2 Task 6.13 (GAP 9) — Share-to-Canva button is
                now live. Opens <CanvaShareDialog> with the currently rotated
                finding; Demo Mode is forwarded so anonymized output is
                preserved on the shareable surface. */}
            <HeroCanvaShare finding={finding} totalFindings={totalFindings} demoMode={demoMode} />
          </div>
          {/* 2026-06-09 — hide "see all 0" when there are no real findings.
              On demo data (totalFindings === 0) the link pointed to an
              empty /findings page and the "0" read as a bug. */}
          {totalFindings > 0 && (
            <Link
              href="/findings"
              className="mt-2 inline-flex items-center gap-1 text-xs text-neutral-400 hover:text-neutral-200"
            >
              see all {totalFindings} <ExternalLink className="h-3 w-3" />
            </Link>
          )}
        </aside>
      </div>
      {/* Plan 4 Phase 2 Task 6.10 (GAP 8) — removed the standalone HeroXRay
          sidecar. It rendered a hardcoded `loki/distributor.go` snippet that
          bypassed Demo Mode anonymization. The rotated finding flows through
          HeroData → HeroCodePanel (Demo-Mode-aware) in the main panel above
          and is the single source of code-shape truth for the hero. */}
    </article>
  );
}
