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
import { HeroTerminal } from "@/components/landing/hero-terminal";
import { HeroXray } from "@/components/landing/hero-xray.client";
import { HeroDollarGlow } from "@/components/landing/hero-dollar-glow.client";
import { HeroCostPanel } from "@/components/landing/hero-cost-panel.client";
import { HeroRotate } from "@/components/hero/hero-rotate.client";
import { DetectionCoverageShowcase } from "@/components/landing/detection-coverage-showcase.client";
import { ProofStrip } from "@/components/landing/proof-strip";
import { RoiSnapshot } from "@/components/landing/roi-snapshot.client";
import { LcflTeaser } from "@/components/landing/lcfl-teaser";
import { PricingPreview } from "@/components/landing/pricing-preview";
import { PlatformCoverageBand } from "@/components/landing/platform-coverage-band";
import { FinalCtaBand } from "@/components/shared/final-cta-band";
import { SHARED_TRUST_NUMBERS } from "@/lib/marketing/trust-numbers";
import { JsonLd, softwareApplicationLd, breadcrumbListLd } from "@/components/shared/json-ld";

export const metadata: Metadata = buildMarketingMetadata('landing');


const STEPS = [
  {
    icon: Terminal,
    title: "Install",
    command: "pip install metricguard",
    description: "One command. Zero config. Works with Python 3.11+ on any platform.",
  },
  {
    icon: Zap,
    title: "Scan",
    command: "metricguard scan .",
    description: "Analyzes every file in parallel. Dispatches the right scanner per language automatically.",
  },
  {
    icon: ShieldCheck,
    title: "Protect",
    command: "# Add to CI → block bad merges",
    description: "GitHub Action, GitLab CI, or any pipeline. SARIF output for Code Scanning alerts.",
  },
];

const FEATURES = [
  {
    icon: Globe,
    title: "22 Languages",
    description:
      "Go, Python, TypeScript, JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, and JSON.",
  },
  {
    icon: Target,
    title: "DFA + SSA Precision",
    description:
      "22 DFA backward-tracing engines + 5 inter-procedural SSA taint analyzers (Go, TypeScript, C#, Java, Python) prove values are bounded to suppress false positives.",
  },
  {
    icon: DollarSign,
    title: "FinOps Calculator",
    description:
      "Every finding includes estimated monthly cost impact using real platform pricing — Datadog, CloudWatch, Prometheus, GCP.",
  },
  {
    icon: FileCode2,
    title: "Policy-as-Code",
    description:
      "Define cost budgets, severity gates, and per-team cardinality thresholds in a simple YAML policy file.",
  },
  {
    icon: Users,
    title: "CODEOWNERS",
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
    <section id="roi" className="border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            What would MetricGuard save you?
          </h2>
          <p className="mt-3 text-muted-foreground">
            Sliders below recompute as you type. No sign-up required.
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
      <section className="relative overflow-hidden bg-[var(--mg-bg)]">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 pb-12 pt-20 md:px-6 md:pb-16 md:pt-24 lg:grid-cols-12 lg:gap-8 lg:pt-28">
          {/* Left column — 5/12 */}
          <div className="flex flex-col justify-center lg:col-span-5">
            <Badge variant="outline" className="mb-5 w-fit border-[var(--mg-info)]/40 bg-[var(--mg-info)]/10 px-3 py-1 text-xs font-medium uppercase tracking-wider text-[var(--mg-info)]">
              Shift-Left FinOps for Observability
            </Badge>

            <h1 className="break-words hyphens-auto font-extrabold leading-[1.05] tracking-tight sm:text-balance" style={{ fontSize: 'clamp(28px, 5vw, 64px)', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
              Find the line of code that ships a <HeroDollarGlow>$47,000</HeroDollarGlow> monitoring bill.
            </h1>

            <p className="mt-6 max-w-[60ch] text-[18px] leading-relaxed text-muted-foreground">
              MetricGuard traces unbounded runtime values from source to metric sink across 22 languages — before they reach Datadog, Prometheus, CloudWatch or OTel. {SHARED_TRUST_NUMBERS.precisionPercent} trap-corpus precision. {SHARED_TRUST_NUMBERS.fpSuppressionPercent} false-positive suppression.
            </p>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <Button size="lg" className="bg-[var(--mg-danger)] text-white hover:bg-[var(--mg-danger)]/90" asChild>
                <Link href="/sign-up">
                  Get Started — $50/scan
                  <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button variant="outline" size="lg" asChild>
                <a href="mailto:sales@metricguard.io?subject=MetricGuard%20Enterprise%20inquiry&body=Source%3A%20landing-hero">
                  Talk to Sales
                </a>
              </Button>
            </div>

            <p className="mt-4 font-mono text-xs text-muted-foreground">
              <code className="rounded bg-card/60 px-2 py-1">pip install metricguard</code>
            </p>

            <p className="mt-3 text-xs text-muted-foreground">
              No credit card. Credits never expire. SOC 2 attestation artifact included.
            </p>

            {/* Cinematic-D dollar moment — Spec §4 GAP 1: 84px / weight-900 glow */}
            <HeroCostPanel amount={47000} />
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

        <ProofStrip />
      </section>

      {/* Recent cardinality bombs — auto-rotating gallery (Spec §4 GAP 2) */}
      <section
        aria-labelledby="recent-bombs-heading"
        className="border-b border-border bg-background/40"
      >
        <div className="mx-auto max-w-6xl px-4 py-12 md:px-6 md:py-16">
          <h2
            id="recent-bombs-heading"
            className="mb-6 text-2xl font-semibold tracking-tight md:text-3xl"
          >
            Recent cardinality bombs
          </h2>
          <p className="mb-8 max-w-2xl text-sm text-muted-foreground md:text-base">
            Real patterns we&apos;ve traced in the wild. Each one is one source line away from a
            five-figure invoice.
          </p>
          <div className="relative">
            <HeroRotate>
              <article className="rounded-2xl border border-border bg-card p-6 md:p-8">
                <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  Datadog · runtime label
                </p>
                <h3 className="mt-2 text-xl font-semibold">
                  request_id leaks into a Datadog tag
                </h3>
                <p className="mt-3 text-sm text-muted-foreground md:text-base">
                  A per-request UUID lands inside <code>tags=[&quot;request_id:&quot;+req.id]</code> on
                  a counter — 7,200 new time series per minute, $47,000/mo at list price.
                </p>
              </article>
              <article className="rounded-2xl border border-border bg-card p-6 md:p-8">
                <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  CloudWatch · EMF dimension
                </p>
                <h3 className="mt-2 text-xl font-semibold">
                  user_id used as an EMF dimension
                </h3>
                <p className="mt-3 text-sm text-muted-foreground md:text-base">
                  A high-cardinality identifier emitted as a CloudWatch EMF dimension — 1.2M unique
                  metric names, $32,000/mo overage on the Embedded Metric Format ingest.
                </p>
              </article>
              <article className="rounded-2xl border border-border bg-card p-6 md:p-8">
                <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  Prometheus · histogram label
                </p>
                <h3 className="mt-2 text-xl font-semibold">
                  URL path used as a histogram label
                </h3>
                <p className="mt-3 text-sm text-muted-foreground md:text-base">
                  A raw path (with query string) used as a label on a request-latency histogram —
                  unbounded label set causes the Prometheus server to OOM after 14 days.
                </p>
              </article>
            </HeroRotate>
          </div>
        </div>
      </section>

      <section className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="text-center">
              <h2 className="text-3xl font-bold md:text-4xl">
                One Line of Code.{" "}
                <span className="text-red-400">$47,000/month.</span>
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
                When a runtime value like a user ID, UUID, or request path leaks into a metric label,
                it creates one time series per unique value. At scale, that is a cardinality explosion.
              </p>
            </div>
          </ScrollReveal>

          <ScrollReveal delay={0.15}>
            <div className="mt-12 grid gap-6 md:grid-cols-2">
              <div className="overflow-hidden rounded-xl border border-red-500/20">
                <div className="flex items-center justify-between border-b border-border/50 bg-[#0d1117] px-4 py-2">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <Badge variant="critical" className="text-[10px]">UNBOUNDED</Badge>
                </div>
                <div className="mg-code-panel-tinted p-5 font-mono text-sm leading-relaxed">
                  <div className="text-muted-foreground"># Python &mdash; Prometheus</div>
                  <div className="mt-2 text-foreground">
                    counter.labels(
                  </div>
                  <div className="text-red-400">
                    {"    "}user_id=request.user.id{"  "}
                    <span className="text-red-400/60"># &larr; 1M users = 1M series</span>
                  </div>
                  <div className="text-foreground">).inc()</div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-emerald-500/20">
                <div className="flex items-center justify-between border-b border-border/50 bg-[#0d1117] px-4 py-2">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <Badge variant="success" className="text-[10px]">BOUNDED</Badge>
                </div>
                <div className="mg-code-panel-tinted p-5 font-mono text-sm leading-relaxed">
                  <div className="text-muted-foreground"># Python &mdash; Prometheus</div>
                  <div className="mt-2 text-foreground">
                    counter.labels(
                  </div>
                  <div className="text-emerald-400">
                    {"    "}endpoint=&quot;/api/users&quot;{"  "}
                    <span className="text-emerald-400/60"># &larr; fixed, bounded value</span>
                  </div>
                  <div className="text-foreground">).inc()</div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-red-500/20">
                <div className="flex items-center justify-between border-b border-border/50 bg-[#0d1117] px-4 py-2">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <Badge variant="critical" className="text-[10px]">UNBOUNDED</Badge>
                </div>
                <div className="mg-code-panel-tinted p-5 font-mono text-sm leading-relaxed">
                  <div className="text-muted-foreground">// Go &mdash; Datadog</div>
                  <div className="mt-2 text-foreground">
                    statsd.Incr(&quot;api.requests&quot;,
                  </div>
                  <div className="text-red-400">
                    {"    "}[]string&#123;&quot;user_id:&quot; + req.UserID&#125;,{"  "}
                    <span className="text-red-400/60"># &larr; 1M users = 1M tag values</span>
                  </div>
                  <div className="text-foreground">{"    "}1)</div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-emerald-500/20">
                <div className="flex items-center justify-between border-b border-border/50 bg-[#0d1117] px-4 py-2">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <Badge variant="success" className="text-[10px]">BOUNDED</Badge>
                </div>
                <div className="mg-code-panel-tinted p-5 font-mono text-sm leading-relaxed">
                  <div className="text-muted-foreground">// Go &mdash; Datadog</div>
                  <div className="mt-2 text-foreground">
                    statsd.Incr(&quot;api.requests&quot;,
                  </div>
                  <div className="text-emerald-400">
                    {"    "}[]string&#123;&quot;region:&quot; + region&#125;,{"  "}
                    <span className="text-emerald-400/60"># &larr; bounded enum (us-east, eu-west, &hellip;)</span>
                  </div>
                  <div className="text-foreground">{"    "}1)</div>
                </div>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>


      <section className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <h2 className="text-3xl font-bold md:text-4xl">Three Steps to Zero Cardinality Debt</h2>
              <p className="mt-3 text-muted-foreground">
                From install to production-safe in under five minutes.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-6 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <ScrollReveal key={step.title} delay={i * 0.1}>
                <Card className="glass h-full">
                  <CardHeader>
                    <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <step.icon className="h-5 w-5" />
                    </div>
                    <CardTitle className="text-lg">
                      <span className="mr-2 text-primary">{i + 1}.</span>
                      {step.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <code className="block rounded-md bg-[#0a0e14] px-3 py-2 font-mono text-xs text-muted-foreground">
                      {step.command}
                    </code>
                    <p className="mt-3 text-sm text-muted-foreground">{step.description}</p>
                  </CardContent>
                </Card>
              </ScrollReveal>
            ))}
          </div>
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
                <Card className="glass h-full transition-shadow hover:glow-sm">
                  <CardHeader>
                    <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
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
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      <RoiSnapshotSection />

      <LcflTeaser />

      <section className="border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <div className="mb-10 text-center">
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">See it run</h2>
            <p className="mt-3 text-muted-foreground">The same scanner — invoked from your terminal.</p>
          </div>
          <HeroTerminal className="shadow-2xl shadow-primary/5" />
        </div>
      </section>

      <PricingPreview />

      <DetectionCoverageShowcase />

      <PlatformCoverageBand />

      <FinalCtaBand sourceTag="landing-final" />
    </>
  );
}
