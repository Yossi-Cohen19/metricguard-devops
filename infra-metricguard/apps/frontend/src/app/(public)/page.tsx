import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { buildMarketingMetadata } from "@/lib/marketing/seo";
import {
  Globe,
  Target,
  DollarSign,
  FileCode2,
  Users,
  GitBranch,
  ArrowRight,
  Zap,
  Terminal,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollReveal } from "@/components/landing/scroll-reveal";
import { SeeItRun } from "@/components/landing/see-it-run/see-it-run";
import { SeeItRunSection } from "@/components/landing/see-it-run/see-it-run-section";
import { SeeItRunAmbient } from "@/components/landing/see-it-run/see-it-run-ambient.client";
import { ThreeSurfacesAside } from "@/components/landing/see-it-run/three-surfaces-aside";
import { HeroXray } from "@/components/landing/hero-xray.client";
import { HeroAmbient } from "@/components/landing/hero-ambient.client";
import { CardinalityExplosion } from "@/components/landing/cardinality-explosion.client";
import { CopyableInstall } from "@/components/landing/copyable-install.client";
import { StepCommand } from "@/components/landing/step-command.client";
import { SpotlightCard } from "@/components/landing/spotlight-card.client";
import { ReceiptsTooltip } from "@/components/landing/receipts-tooltip.client";
import { ProofStrip } from "@/components/landing/proof-strip";
import { RoiSnapshot } from "@/components/landing/roi-snapshot.client";
import { LcflTeaser } from "@/components/landing/lcfl-teaser";
import { PricingPreview } from "@/components/landing/pricing-preview";
import { PlatformCoverageBand } from "@/components/landing/platform-coverage-band";
import { FinalCtaBand } from "@/components/shared/final-cta-band";
import { JsonLd, softwareApplicationLd, breadcrumbListLd } from "@/components/shared/json-ld";

export const metadata: Metadata = buildMarketingMetadata('landing');


const STEPS = [
  {
    icon: Terminal,
    title: "Install",
    prompt: "$" as string | null,
    command: "pip install metricguard",
    copyable: true,
    description: "One command. Zero config. Works with Python 3.11+ on any platform.",
    outcome: "Ready in 30 seconds.",
  },
  {
    icon: Zap,
    title: "Scan",
    prompt: "$" as string | null,
    command: "metricguard scan .",
    copyable: false,
    description: "Analyzes every file in parallel. Dispatches the right scanner per language automatically.",
    outcome: "Sub-minute on most monorepos.",
  },
  {
    icon: ShieldCheck,
    title: "Protect",
    prompt: null as string | null,
    command: "# Add to CI → block bad merges",
    copyable: false,
    description: "GitHub Action, GitLab CI, or any pipeline. SARIF output for Code Scanning alerts.",
    outcome: "Hard gate before merge.",
  },
];

const FEATURES = [
  {
    icon: Globe,
    title: "22-Language Coverage",
    description:
      "Go, Python, TypeScript, JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, and JSON.",
  },
  {
    icon: Target,
    title: "Deterministic Taint Tracing",
    description:
      "22 DFA backward-tracing engines + 5 inter-procedural SSA taint analyzers (Go, TypeScript, C#, Java, Python) prove values are bounded to suppress false positives.",
  },
  {
    icon: DollarSign,
    title: "Financial Impact Engine",
    description:
      "Every finding carries an estimated monthly impact using vendor-aware pricing models, with live enrichment available on Enterprise.",
  },
  {
    icon: FileCode2,
    title: "Policy-as-Code",
    description:
      "Define cost budgets, severity gates, and per-team cardinality thresholds in a simple YAML policy file.",
  },
  {
    icon: Users,
    title: "CODEOWNERS Routing",
    description:
      "Route findings to the right team automatically. Cost attribution by owner for executive reporting.",
  },
  {
    icon: GitBranch,
    title: "CI/CD Native",
    description:
      "GitHub Action with PR comments, SARIF for Code Scanning, JUnit XML for Jenkins, baseline suppression for legacy debt.",
  },
];

function RoiSnapshotSection() {
  return (
    <section id="roi">
      <div className="mx-auto max-w-6xl px-4 pb-12 pt-20 md:px-6 md:pb-16 md:pt-28">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            Estimate your monthly cardinality risk.
          </h2>
          <p className="mt-3 text-muted-foreground">
            Adjust spend and service count to model preventable observability waste. No sign-up required.
          </p>
        </div>
        <RoiSnapshot />
      </div>
    </section>
  );
}

export default function LandingPage() {
  return (
    <>
      <JsonLd data={softwareApplicationLd()} />
      <JsonLd data={breadcrumbListLd([{ name: 'Home', url: '/' }])} />
      {/* 2026-06-09 — section-level bg-[var(--mg-bg)] removed; the public
          layout now owns the dark base + radial gradients so the page
          reads as one continuous surface. The asymmetric 2-col hero
          structure (5/12 text · 7/12 X-Ray) is the canonical hero per
          the design contract in prompts/dashboard_landing_handover_*.md. */}
      <section className="relative overflow-hidden">
        {/* M5 — Higgsfield hero ambient loop. Absolute inset-0, z-0,
            pointer-events:none, aria-hidden — pure atmosphere behind the hero.
            The page is fully functional with this layer absent (or disabled via
            ?ambient=off / reduced-motion / ?snapshot=true). The hero content
            below is wrapped in `relative z-10` so HeroXray stays interactive on
            top. No <Suspense> needed — HeroAmbient reads its gates via
            useSyncExternalStore, not useSearchParams. */}
        <HeroAmbient />
        <div className="relative z-10">
        {/* Asymmetrical 2-column hero: 5/12 left (text + CTAs) + 7/12 right
            (HeroXray code/IDE window). Mobile collapses to a single column
            with the X-Ray below the text. */}
        <div className="mx-auto grid max-w-7xl gap-10 px-4 pb-12 pt-20 md:px-6 md:pb-16 md:pt-24 lg:grid-cols-12 lg:gap-8 lg:pt-28">
          {/* Left column — 5/12 */}
          <div className="flex flex-col justify-center lg:col-span-5">
            <Badge variant="outline" className="mb-5 w-fit border-[var(--mg-info)]/40 bg-[var(--mg-info)]/10 px-3 py-1 text-xs font-medium uppercase tracking-wider text-[var(--mg-info)]">
              Shift-Left FinOps for Observability
            </Badge>

            {/* 2026-06-09 — H1 clamp max dropped 64px → 52px because the 5/12
                hero column is only ~495px wide at 1440px viewport; 64px was
                forcing a 4-line cramped wrap ("Find the line of / code
                behind / your next / monitoring bill."). 52px lets it sit on
                2 lines cleanly. The 28px floor + 4vw scaling are unchanged. */}
            <h1 className="break-words hyphens-auto font-extrabold leading-[1.05] tracking-tight text-slate-50 sm:text-balance" style={{ fontSize: 'clamp(28px, 4vw, 52px)', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
              Find the line of code behind your next{' '}
              <span
                data-testid="hero-h1-gradient"
                className="bg-gradient-to-r from-slate-200 via-emerald-200 to-emerald-400 bg-clip-text text-transparent"
              >monitoring bill</span>.
            </h1>

            <p className="mt-6 max-w-[60ch] text-[18px] leading-relaxed text-muted-foreground">
              MetricGuard traces unbounded metric labels from source to sink across 22 languages and{' '}
              <ReceiptsTooltip content="Static SDK, wire-format, collector, and opt-in live API coverage.">
                40+ verified observability platforms
              </ReceiptsTooltip>
              . A deterministic, 5-layer static analysis and impact gate for your local CLI and CI. No LLMs in the analysis path. No source code leaves your environment.
            </p>

            <div className="mt-7 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
              <Button size="lg" className="bg-[var(--mg-danger)] text-white hover:bg-[var(--mg-danger)]/90" asChild>
                <Link href="/sign-up">
                  Get Started
                  <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <CopyableInstall />
            </div>

            <p className="mt-4 text-xs text-muted-foreground">
              Runs in your CLI and CI. Credits never expire. SOC 2 evidence included.
            </p>
          </div>

          {/* Right column — 7/12 */}
          <div className="lg:col-span-7">
            {/* Audit batch rank=16 — HeroXray uses useSearchParams which Next 15
                requires to be wrapped in a Suspense boundary, and the wrapper
                lets the rest of the hero stream while the client hook resolves
                the URL. Fallback height matches the rendered panel so the page
                does not jump on hydration. */}
            <Suspense fallback={<div className="h-[420px] rounded-lg border border-border bg-muted/10" aria-hidden="true" />}>
              <HeroXray />
            </Suspense>
          </div>
        </div>

        {/* Stats row — full-width band below the asymmetrical hero. Wrapped in
            ScrollReveal so the stats fade+settle as the user scrolls past the
            hero. Hero text above stays static per above-the-fold convention
            (M3 audit Task 2 Commit A). */}
        <ScrollReveal>
          <ProofStrip />
        </ScrollReveal>
        </div>
      </section>

      {/* Cardinality Explosion — cinematic interstitial after the hero. Pure
          Higgsfield abstract atmosphere (no UI/text/glyphs in the asset). The
          only words are the DOM caption below. AmbientVideo handles
          ?ambient=off / ?snapshot=true / reduced-motion + offscreen-pause. The
          section keeps min-height so the band is correct even with the asset
          absent or ambient disabled. */}
      <section className="relative overflow-hidden border-b border-border">
        <CardinalityExplosion />
        <div className="relative z-10 mx-auto flex min-h-[60vh] max-w-7xl items-center justify-center px-4 py-24 md:min-h-[80vh] md:px-6">
          <p className="max-w-3xl text-balance text-center text-2xl font-semibold tracking-tight text-foreground md:text-4xl [text-shadow:0_2px_24px_rgba(0,0,0,0.85)]">
            One label. A million time series.
          </p>
        </div>
      </section>

      <PlatformCoverageBand />

      <section className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">From install to protected merges.</h2>
              <p className="mt-3 text-muted-foreground">
                Run locally, scan in CI, and stop high-cardinality labels before they ship.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-6 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <ScrollReveal key={step.title} delay={i * 0.1}>
                <Card className="glass group relative flex h-full flex-col transition-colors duration-200 hover:border-emerald-400/30 hover:bg-card/80">
                  <CardHeader>
                    <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-emerald-400/15 group-hover:text-emerald-300">
                      <step.icon className="h-5 w-5" />
                    </div>
                    <CardTitle className="text-lg">
                      <span className="mr-2 text-primary">{i + 1}.</span>
                      {step.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col">
                    <StepCommand
                      prompt={step.prompt}
                      command={step.command}
                      copyable={step.copyable}
                    />
                    <p className="mt-3 text-sm text-muted-foreground">{step.description}</p>
                    <p className="mt-auto pt-3 text-xs text-emerald-300/70">{step.outcome}</p>
                  </CardContent>
                </Card>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* M6 — see-it-run ambient slot. `relative overflow-hidden` makes this
          section the positioning context for the absolute-inset-0 ambient
          (added in the component wire-up commit); the inner content gets
          `relative z-10` so the SeeItRun terminal foreground stays above it. */}
      <section className="relative overflow-hidden border-b border-border">
        <SeeItRunAmbient />
        <div className="relative z-10 mx-auto max-w-6xl px-4 py-16 md:px-6 md:py-20">
          <SeeItRunSection>
            <div className="grid gap-8 lg:grid-cols-[minmax(0,0.72fr)_minmax(320px,0.28fr)] lg:items-start">
              <div>
                <div className="mb-8 max-w-2xl">
                  <Badge variant="outline" className="mb-4 border-emerald-400/25 bg-emerald-400/10 text-emerald-300">
                    Local proof
                  </Badge>
                  <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">See it run</h2>
                  <p className="mt-3 text-muted-foreground">
                    The same scanner developers run locally becomes the CI gate, SARIF upload,
                    and dashboard evidence trail.
                  </p>
                </div>
                <SeeItRun />
              </div>

              <aside className="space-y-4 rounded-xl border border-white/10 bg-card/50 p-5 shadow-[0_18px_80px_rgba(0,0,0,0.18)] backdrop-blur-xl">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    Output turns into workflow
                  </p>
                  <h3 className="mt-2 text-xl font-semibold tracking-tight">
                    One command, three surfaces.
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    Every scan produces local terminal feedback, CI-safe policy status,
                    and dashboard context for the team that owns the code.
                  </p>
                </div>

                <ThreeSurfacesAside />

                <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 p-4">
                  <div className="flex items-center gap-2 text-sm font-medium text-emerald-200">
                    <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                    Ready for private codebases
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-emerald-100/70">
                    The scanner runs inside your developer machine or CI runner. Uploads contain
                    evidence and findings, not your source tree.
                  </p>
                </div>
              </aside>
            </div>
          </SeeItRunSection>
        </div>
      </section>

      <section id="features" className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <Badge variant="default" className="mb-4">Capabilities</Badge>
              <h2 className="text-3xl font-bold md:text-4xl">
                Enterprise-Grade Detection
              </h2>
              <p className="mt-3 text-muted-foreground">
                Multi-layer analysis that catches what linters and code review miss.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature, i) => (
              <ScrollReveal key={feature.title} delay={i * 0.06}>
                <SpotlightCard className="h-full rounded-xl">
                  <Card className="glass group h-full transition-colors duration-200 hover:border-emerald-400/30 hover:bg-card/80">
                    <CardHeader>
                      <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-400/15 bg-emerald-400/10 text-emerald-300 transition-colors group-hover:border-emerald-400/30 group-hover:bg-emerald-400/15">
                        <feature.icon className="h-5 w-5" />
                      </div>
                      <CardTitle className="text-base">{feature.title}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <CardDescription className="text-sm leading-relaxed">
                        {feature.description}
                      </CardDescription>
                    </CardContent>
                  </Card>
                </SpotlightCard>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      <RoiSnapshotSection />

      <ScrollReveal>
        <LcflTeaser />
      </ScrollReveal>

      <PricingPreview />

      <FinalCtaBand sourceTag="landing-final" />
    </>
  );
}
