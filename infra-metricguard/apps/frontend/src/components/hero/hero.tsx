import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, Code2, ExternalLink, ListChecks, Radar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FindingTraceFlow, type FindingTraceStage } from "@/components/findings/finding-trace-flow";
import { estimateSourceLabel, type EstimateSource } from "@/lib/impact-methodology";
import { HeroEmptyNoScans } from "./hero-empty-no-scans";
import { HeroAllClean } from "./hero-all-clean";
import { HeroCodePanel } from "./hero-code-panel.client";
import { HeroDollarGlow } from "./hero-dollar-glow.client";
import { HeroCanvaShare } from "./hero-canva-share.client";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import { costCoverage, costIsStated } from "@/lib/findings/cost-state";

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
  costWithheld?: boolean | null;
  costMath: string;
  vendor: string;
  estimateSource?: EstimateSource;
  estimateSourceLabel?: string;
  costBasis?: string;
  classification?: string;
  ssaSink?: string;
  matchedGate?: string;
  category?: string;
  labelName?: string;
  metricName?: string;
  traceSteps?: string[];
}

export type HeroProps =
  | {
      variant: "happy";
      finding: HeroFinding;
      rankedFindings?: HeroFinding[];
      totalFindings: number;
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
      lastScanRelative: string;
      totalScans?: number;
      policyPassRate?: number;
    };

function formatHeroUsd(amount: number): string {
  return `$${Math.round(amount).toLocaleString("en-US")}`;
}

function rankedHeroFindings(findings: HeroFinding[], activeId: string): HeroFinding[] {
  const unique = new Map(findings.map((finding) => [finding.id, finding]));
  return Array.from(unique.values()).sort((a, b) => {
    const aStated = costIsStated({ estimated_monthly_cost: a.monthlyCost, cost_withheld: a.costWithheld });
    const bStated = costIsStated({ estimated_monthly_cost: b.monthlyCost, cost_withheld: b.costWithheld });
    if (aStated !== bStated) return bStated ? 1 : -1;
    if (aStated && b.monthlyCost !== a.monthlyCost) return b.monthlyCost - a.monthlyCost;
    if (a.id === activeId) return -1;
    if (b.id === activeId) return 1;
    return a.file.localeCompare(b.file);
  });
}

function estimateSourceBadgeClass(source?: EstimateSource): string {
  if (source === "observed") {
    return "border-emerald-400/30 bg-emerald-400/10 text-emerald-200";
  }
  if (source === "customized") {
    return "border-primary/30 bg-primary/10 text-primary";
  }
  return "border-white/10 bg-white/[0.045] text-neutral-400";
}

function heroTraceStages(finding: HeroFinding): FindingTraceStage[] {
  const firstTraceStep = finding.traceSteps?.find((step) => step.trim().length > 0);
  return [
    {
      title: "Detection",
      eyebrow: "Rule",
      body: finding.ruleId,
      meta: finding.language,
      tone: "info",
    },
    {
      title: "Classification",
      eyebrow: "Signal",
      body: finding.classification || "Deterministic engine proof",
      meta: finding.matchedGate || finding.dangerVar || "unbounded label",
      tone: "danger",
    },
    {
      title: "Metric sink",
      eyebrow: "Reachability",
      body: firstTraceStep || finding.ssaTrace,
      meta: finding.vendor,
      tone: "warning",
    },
  ];
}

function HeroEvidenceChips({ finding }: { finding: HeroFinding }) {
  const chips = [
    finding.labelName ? ["Label", finding.labelName] : null,
    finding.metricName ? ["Metric", finding.metricName] : null,
    finding.category ? ["Category", finding.category] : null,
    finding.ssaSink ? ["Sink", finding.ssaSink] : null,
  ].filter(Boolean) as [string, string][];

  if (chips.length === 0 && !finding.matchedGate) return null;

  return (
    <div data-testid="hero-evidence-chips" className="mt-4 flex flex-wrap gap-2">
      {chips.map(([label, value]) => (
        <span
          key={`${label}-${value}`}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-neutral-300"
        >
          <span className="font-mono uppercase tracking-wider text-neutral-400">{label}</span>
          <span className="min-w-0 truncate font-mono">{value}</span>
        </span>
      ))}
      {finding.matchedGate && (
        <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-[11px] text-emerald-200">
          <span className="font-mono uppercase tracking-wider text-emerald-300/80">Gate</span>
          <span className="min-w-0 truncate font-mono">{finding.matchedGate}</span>
        </span>
      )}
    </div>
  );
}

export function Hero(props: HeroProps) {
  if (props.variant === "no-scans") return <HeroEmptyNoScans />;
  if (props.variant === "all-clean")
    return (
      <HeroAllClean
        lastScanRelative={props.lastScanRelative}
        totalScans={props.totalScans}
        policyPassRate={props.policyPassRate}
      />
    );

  const { finding, totalFindings } = props;
  const showDemoRibbon = props.demoData === true;
  const hasCode = finding.code.trim().length > 0;
  const location = finding.line > 0 ? `${finding.file}:${finding.line}` : finding.file;
  const ranked = rankedHeroFindings(props.rankedFindings ?? [finding], finding.id);
  const activeRank = Math.max(0, ranked.findIndex((candidate) => candidate.id === finding.id));
  const showRankedRail = ranked.length > 1;
  const sourceLabel = finding.estimateSourceLabel ?? estimateSourceLabel(finding.estimateSource);
  const sourceBadgeClass = estimateSourceBadgeClass(finding.estimateSource);
  const findingCost = costCoverage({
    estimated_monthly_cost: finding.monthlyCost,
    cost_withheld: finding.costWithheld,
  });
  const findingCostStated = costIsStated({
    estimated_monthly_cost: finding.monthlyCost,
    cost_withheld: finding.costWithheld,
  });
  return (
    <article
      data-hero-variant="happy"
      data-hero-count={showRankedRail ? "multiple" : "single"}
      data-testid="hero-region"
      className="relative isolate w-full overflow-hidden rounded-2xl border border-emerald-400/20 bg-neutral-950 p-5 shadow-2xl shadow-emerald-950/20 md:p-6"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_20%_15%,rgba(16,185,129,0.20),transparent_30%),radial-gradient(circle_at_78%_18%,rgba(59,130,246,0.12),transparent_28%),linear-gradient(135deg,rgba(15,23,42,0.78),rgba(2,6,23,0.96))]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-300/50 to-transparent"
      />
      {/* Plan 4 Phase 3 Inc 13 Task 13.1 — DEMO DATA ribbon, top-right.
          Renders only when the happy variant is showing the synthetic
          SYNTHETIC_HERO_FINDING (i.e. there were zero real findings and
          `_hero-data.tsx` routed the empty branch here instead of to the
          all-clean variant). */}
      {showDemoRibbon && (
        <span
          data-testid="hero-demo-data-ribbon"
          aria-label="Demo data — no real findings to display"
          className="absolute top-3 right-3 z-10 inline-flex items-center rounded-full border border-[hsl(var(--mg-info)/0.4)] bg-[hsl(var(--mg-info)/0.15)] px-2 py-0.5 font-mono text-[11px] uppercase tracking-widest text-[hsl(var(--mg-info))] backdrop-blur"
        >
          DEMO DATA
        </span>
      )}
      <div
        data-hero-grid
        className="relative grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(320px,0.56fr)]"
      >
        <section
          aria-label="Finding spotlight"
          className="flex min-w-0 flex-col self-start rounded-xl border border-white/10 bg-black/25 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-emerald-200">
              <Radar aria-hidden="true" className="h-3.5 w-3.5" />
              Finding x-ray
            </span>
            <span className="font-mono text-[10px] uppercase tracking-widest text-neutral-400">
              {activeRank + 1}/{ranked.length}
            </span>
          </div>
          <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-neutral-950/70 px-3 py-2 text-xs font-mono">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-severity-critical" />
            <span className="min-w-0 max-w-full truncate text-neutral-200">{location}</span>
            <Badge variant="outline" className="border-primary/30 bg-primary/10 text-[10px] text-primary">{finding.language}</Badge>
            <Badge variant="outline" className="border-severity-medium/30 bg-severity-medium/10 text-[10px] text-severity-medium">{finding.ruleId}</Badge>
          </div>
          {hasCode ? (
            <div
              data-testid="hero-code-frame"
              tabIndex={0}
              aria-label="Hero finding code snippet"
              className="relative mt-3 max-h-56 overflow-x-auto overflow-y-auto rounded-lg border border-white/10 bg-neutral-950 px-4 py-3 font-mono text-xs leading-5 text-neutral-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] [scrollbar-color:rgba(148,163,184,0.55)_transparent] [scrollbar-width:thin] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-600 [&::-webkit-scrollbar-track]:bg-transparent"
            >
              <HeroCodePanel
                code={finding.code}
                language={finding.language ?? "go"}
                dangerVar={finding.dangerVar}
              />
            </div>
          ) : (
            <div
              tabIndex={0}
              aria-label="Hero finding code snippet unavailable"
              className="relative mt-3 overflow-hidden rounded-lg border border-white/10 bg-neutral-950/70 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] focus:outline-none focus-visible:ring-2 focus-visible:ring-severity-medium/70"
            >
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-severity-critical/50 via-severity-medium/40 to-emerald-300/40" aria-hidden="true" />
              <div className="flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-severity-medium/25 bg-severity-medium/10 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-severity-medium">
                    <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
                    Source snippet pending
                  </div>
                  <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                    Finding source excerpt is not available for this upload. Location, cost, and engine proof are still attached.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-md border border-white/10 bg-black/25 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-neutral-400">Rule</p>
                    <p className="mt-1 truncate font-mono text-xs text-neutral-100">{finding.ruleId}</p>
                  </div>
                  <div className="rounded-md border border-white/10 bg-black/25 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-neutral-400">Signal</p>
                    <p className="mt-1 truncate font-mono text-xs text-amber-100">{finding.dangerVar || "unbounded label"}</p>
                  </div>
                  <div className="rounded-md border border-white/10 bg-black/25 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-neutral-400">Impact</p>
                    <CostEstimateValue
                      formattedKnownValue={`${formatHeroUsd(finding.monthlyCost)}/mo`}
                      coverage={findingCost}
                      className="mt-1 block font-mono text-xs text-red-100"
                      unavailableClassName="text-neutral-400"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
          <FindingTraceFlow
            stages={heroTraceStages(finding)}
            density="compact"
            testId="hero-trace-flow"
            className="mt-4 bg-neutral-950/35"
          />
          <HeroEvidenceChips finding={finding} />
          {finding.traceSteps && finding.traceSteps.length > 1 && (
            <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
              <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
                Deterministic trace
              </p>
              <ol className="mt-2 space-y-1.5 text-xs text-neutral-300">
                {finding.traceSteps.slice(0, 3).map((step, index) => (
                  <li key={`${step}-${index}`} className="flex gap-2">
                    <span className="font-mono text-neutral-400">{index + 1}</span>
                    <span className="min-w-0 break-words">{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-full border border-white/10 bg-black/20 px-3 py-2">
            <span className="inline-flex items-center gap-2 text-xs text-neutral-300">
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-emerald-300" />
              Source-to-sink proof attached
            </span>
            <span className="font-mono text-[10px] uppercase tracking-widest text-emerald-300">
              Evidence ready
            </span>
          </div>
        </section>

        <aside aria-label="Finding impact" className="flex self-stretch flex-col items-start gap-4 rounded-xl border border-white/10 bg-neutral-950/55 p-4 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-neutral-400">
              <Radar aria-hidden="true" className="h-3.5 w-3.5 text-severity-critical" />
              Projected Monthly Impact
            </span>
            <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest ${sourceBadgeClass}`}>
              {sourceLabel}
            </span>
          </div>
          {findingCostStated ? (
            <p className="flex items-baseline" aria-label={`Projected monthly impact ${finding.monthlyCost} dollars`}>
              <HeroDollarGlow amount={finding.monthlyCost} />
            </p>
          ) : (
            <CostEstimateValue
              formattedKnownValue={formatHeroUsd(finding.monthlyCost)}
              coverage={findingCost}
              className="text-3xl font-bold text-neutral-200"
              unavailableClassName="text-neutral-400"
              testId="hero-cost-unavailable"
            />
          )}
          <p className="text-sm leading-6 text-neutral-400">
            {findingCostStated
              ? `If shipped to production on the ${finding.vendor} tier.`
              : "Cost is not included in portfolio totals until an estimate is available."}
          </p>
          {findingCostStated && finding.monthlyCost > 0 && (
            <div className="w-full rounded-lg border border-white/10 bg-black/20 p-3">
              <p
                data-testid="hero-cost-math"
                className="font-mono text-sm leading-6 text-neutral-400"
              >
                {finding.costMath}
              </p>
              {finding.costBasis && (
                <p className="mt-1 text-xs text-neutral-400">{finding.costBasis}</p>
              )}
            </div>
          )}
          <div className="grid w-full gap-2 rounded-lg border border-white/10 bg-black/20 p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-neutral-400"><AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 text-severity-critical" />Exposure</span>
              <span className="min-w-0 truncate font-mono text-severity-critical">{finding.dangerVar || "unbounded value"}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-neutral-400">Location</span>
              <span className="min-w-0 truncate font-mono text-neutral-200">
                {finding.line > 0 ? `line ${finding.line}` : finding.file}
              </span>
            </div>
          </div>
          {showRankedRail && (
            <div data-testid="hero-ranked-findings" className="w-full rounded-lg border border-white/10 bg-black/20 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-200">
                  <ListChecks aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                  Ranked findings
                </span>
                <span className="font-mono text-[10px] text-neutral-400">
                  {activeRank + 1}/{ranked.length}
                </span>
              </div>
              <ol className="space-y-1.5">
                {ranked.slice(0, 4).map((candidate, index) => {
                  const active = candidate.id === finding.id;
                  return (
                    <li key={candidate.id}>
                      <Link
                        href={`/findings/${candidate.id}`}
                        className={`grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-2 rounded-md border px-2 py-1.5 text-xs transition-colors ${
                          active
                            ? "border-primary/30 bg-primary/10 text-neutral-100"
                            : "border-transparent text-neutral-400 hover:border-white/10 hover:bg-white/[0.04] hover:text-neutral-200"
                        }`}
                      >
                        <span className="font-mono text-[10px] text-neutral-400">{index + 1}</span>
                        <span className="min-w-0 truncate font-mono">{candidate.ruleId}</span>
                        <CostEstimateValue
                          formattedKnownValue={formatHeroUsd(candidate.monthlyCost)}
                          coverage={costCoverage({
                            estimated_monthly_cost: candidate.monthlyCost,
                            cost_withheld: candidate.costWithheld,
                          })}
                          className={active ? "font-mono text-severity-critical" : "font-mono text-neutral-400"}
                          unavailableClassName="text-neutral-400"
                        />
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button asChild className="bg-neutral-100 text-neutral-950 hover:bg-white">
              <Link href={`/findings/${finding.id}`}>
                Open finding <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </Button>
            {/* Plan 4 Phase 2 Task 6.13 (GAP 9) — Share-to-Canva button is
                now live. Opens <CanvaShareDialog> with the currently rotated
                finding. */}
            <HeroCanvaShare finding={finding} totalFindings={totalFindings} />
          </div>
          {/* 2026-06-09 — hide "see all 0" when there are no real findings.
              On demo data (totalFindings === 0) the link pointed to an
              empty /findings page and the "0" read as a bug. */}
          {totalFindings > 1 && (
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
          bypassed the rotated finding path. The current finding flows through
          HeroData → HeroCodePanel in the main panel above
          and is the single source of code-shape truth for the hero. */}
    </article>
  );
}
