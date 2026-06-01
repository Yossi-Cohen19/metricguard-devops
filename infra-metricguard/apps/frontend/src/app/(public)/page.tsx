import type { Metadata } from "next";
import Link from "next/link";
import {
  Check,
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
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollReveal } from "@/components/landing/scroll-reveal";
import { HeroTerminal } from "@/components/landing/hero-terminal";
import { CREDIT_BASE_PRICE, CREDIT_BUNDLES, ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";
import { SHARED_TRUST_NUMBERS } from "@/lib/marketing/trust-numbers";

export const metadata: Metadata = {
  title: "MetricGuard — Stop Denial of Wallet Before Production",
  description: `Shift-left FinOps scanner that detects metric cardinality explosions across 22 languages. 2,063 Semgrep rules, 22 DFA + 5 SSA engines, ${SHARED_TRUST_NUMBERS.precisionPercent} precision on the synthetic trap corpus. Enterprise-grade from $50/scan.`,
  openGraph: {
    title: "MetricGuard — Stop Denial of Wallet Before Production",
    description: `Detect metric cardinality explosions before they reach production. 22 languages, 2,063 rules, ${SHARED_TRUST_NUMBERS.precisionPercent} trap-corpus precision. Enterprise-grade from $50/scan.`,
  },
};

const STATS_ROW1 = [
  { value: SHARED_TRUST_NUMBERS.languages, label: "Languages" },
  { value: SHARED_TRUST_NUMBERS.rulesCount, label: "Semgrep Rules" },
  { value: SHARED_TRUST_NUMBERS.trapsCount, label: "Real Cardinality Traps" },
  { value: SHARED_TRUST_NUMBERS.precisionPercent, label: "Trap-Corpus Precision" },
  { value: SHARED_TRUST_NUMBERS.fpSuppressionPercent, label: "FP Suppression Rate" },
];

const STATS_ROW2 = [
  { value: SHARED_TRUST_NUMBERS.dfaEngines, label: "DFA Engines" },
  { value: SHARED_TRUST_NUMBERS.ssaEngines, label: "SSA Deep Taint Analyzers" },
  { value: SHARED_TRUST_NUMBERS.ossRepos, label: "OSS Repos Scanned" },
];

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

const CREDITS_FEATURES = [
  "2,063 Semgrep rules across 22 languages (mix of AST patterns and Semgrep generic-mode regex matchers; DFA + SSA provide the deeper proof)",
  "22 DFA engines (backward tracing; 12 tree-sitter-wired, the rest native-parser or regex)",
  "5 SSA taint analyzers (Go, TypeScript, C#, Java, Python)",
  "Signal Quality Analysis (97.9% accuracy)",
  "Semantic Import Gate (94.4% FP suppression)",
  "YAML, JSON, TOML infra scanners",
  "AWS / GCP / Azure cloud SDK scanners",
  "ORM & Schema Awareness — heuristics today; full Prisma / GORM / JPA / EF Core registry queued for a future release",
  "SARIF + JSON output with evidence + why_risky narrative",
  "Baseline suppression for legacy debt",
  "FinOps cost estimates with fix_priority_score",
  "Policy-as-Code governance",
  "CODEOWNERS integration & cost attribution",
  "Compliance attestation artifact (for SOC 2 / ISO 27001 audit folders)",
];

const ENTERPRISE_EXTRAS = [
  "Unlimited scans — no credit counting",
  "CI/CD: --upload, --staged, --pr-comment-file",
  "GitHub Action with PR comments & SARIF upload",
  "JUnit XML for Jenkins / GitLab / Azure DevOps",
  "Jira / Slack scan alerting on critical findings",
  "SaaS dashboard with findings upload & team leaderboard",
  "30-day offline JWT + 7-day grace (air-gap compatible on Enterprise)",
  "Enterprise Impact Calculator (live API pricing)",
  "Priority support & SLA",
];

const LIVE_INTEGRATED = new Set([
  "Prometheus",
  "Datadog",
  "CloudWatch",
  "GCP Monitoring",
  "Azure Monitor",
]);

const PLATFORMS = [
  "Prometheus",
  "Datadog",
  "OpenTelemetry",
  "CloudWatch",
  "Azure Monitor",
  "GCP Monitoring",
  "StatsD",
  "InfluxDB",
  "Telegraf",
  "Micrometer",
  "New Relic",
  "Dynatrace",
  "Splunk",
  "Honeycomb",
  "Sentry",
  "AppDynamics",
  "Instana",
  "Elastic APM",
  "OpenCensus",
  "OpenTracing",
  "Dropwizard",
  "MicroProfile Metrics",
  "Kamon",
  "Graphite",
  "Wavefront",
  "QuestDB",
  "AWS X-Ray",
  "AWS Lambda Powertools",
  "Cloudflare Analytics Engine",
  "Mixpanel",
  "Amplitude",
  "Segment",
  "PostHog",
  "LaunchDarkly",
  "k6",
  "Axiom",
];

export default function LandingPage() {
  return (
    <>
      <section className="relative overflow-hidden mesh-gradient">
        <div className="mx-auto max-w-6xl px-4 pb-16 pt-20 text-center md:px-6 md:pb-24 md:pt-28 lg:pt-32">
          <Badge variant="success" className="mb-6 px-3 py-1">
            Now scanning 22 languages
          </Badge>

          <h1 className="mx-auto max-w-4xl text-4xl font-extrabold tracking-tight md:text-5xl lg:text-6xl">
            Stop Metric Cardinality Explosions{" "}
            <span className="bg-gradient-to-r from-primary to-blue-300 bg-clip-text text-transparent">
              Before Production
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground md:text-xl">
            MetricGuard catches Denial-of-Wallet issues{" "}
            <span className="font-semibold text-foreground">locally in your CLI</span>, and acts as a{" "}
            <span className="font-semibold text-foreground">bulletproof gate in your CI pipeline</span> &mdash;
            across Prometheus, Datadog, OTel, CloudWatch, and 30+ more platforms.
          </p>
          <p className="mx-auto mt-4 max-w-2xl text-base text-muted-foreground/80 md:text-lg">
            The only FinOps static scanner that traces unbounded runtime values from source to sink.
          </p>

          <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Button size="lg" asChild>
              <Link href="/sign-up">
                Get Started
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Button variant="outline" size="lg" asChild>
              <a
                href="https://github.com/Yossi-Cohen19/MetricGuard"
                target="_blank"
                rel="noopener noreferrer"
              >
                View on GitHub
              </a>
            </Button>
          </div>

          <div className="mt-12">
            <p className="mb-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
              Detects cardinality risks across
            </p>
            <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-2">
              {PLATFORMS.map((p) => (
                <span
                  key={p}
                  className="rounded-full border border-border/60 bg-card/40 px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
                >
                  {p}
                  {LIVE_INTEGRATED.has(p) && (
                    <span className="ml-1.5 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-400">
                      Live API
                    </span>
                  )}
                </span>
              ))}
            </div>
            <p className="mx-auto mt-6 max-w-2xl text-xs text-muted-foreground/70">
              <span className="inline-block rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-400 mr-1.5">
                Live API
              </span>
              On Enterprise: pull live cardinality and pricing from Datadog, Prometheus, AWS CloudWatch, GCP Cloud Monitoring, and Azure Monitor. The remaining {PLATFORMS.length - LIVE_INTEGRATED.size} platforms ship as static SDK-call detection.
            </p>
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
                <div className="bg-[#0a0e14] p-5 font-mono text-sm leading-relaxed">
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
                <div className="bg-[#0a0e14] p-5 font-mono text-sm leading-relaxed">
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
                <div className="bg-[#0a0e14] p-5 font-mono text-sm leading-relaxed">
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
                <div className="bg-[#0a0e14] p-5 font-mono text-sm leading-relaxed">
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
        <div className="mx-auto max-w-6xl px-4 py-16 md:px-6">
          <ScrollReveal>
            <div className="glass rounded-2xl p-6 md:p-8">
              <div className="grid grid-cols-2 gap-6 md:grid-cols-5">
                {STATS_ROW1.map((stat) => (
                  <div key={stat.label} className="text-center">
                    <p className="text-3xl font-bold text-primary md:text-4xl">
                      {stat.value}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{stat.label}</p>
                  </div>
                ))}
              </div>
              <div className="mt-6 border-t border-border/30 pt-6">
                <p className="mb-4 text-center text-xs font-medium uppercase tracking-wider text-muted-foreground/60">
                  Deep Scan Analysis
                </p>
                <div className="grid grid-cols-3 gap-6">
                  {STATS_ROW2.map((stat) => (
                    <div key={stat.label} className="text-center">
                      <p className="text-2xl font-bold text-primary md:text-3xl">
                        {stat.value}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">{stat.label}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-6 border-t border-border/30 pt-6">
                <p className="mb-4 text-center text-xs font-medium uppercase tracking-wider text-muted-foreground/60">
                  Detection Coverage
                </p>
                <div className="text-center">
                  <p className="text-2xl font-bold text-primary md:text-3xl">
                    {PLATFORMS.length}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Observability platforms supported
                  </p>
                </div>
              </div>
            </div>
            <p className="mx-auto mt-6 max-w-3xl text-center text-sm text-muted-foreground md:text-base">
              Validated against <span className="font-medium text-foreground">13,000+ real-world cardinality traps</span>.
              Proven in production with <span className="font-medium text-foreground">350+ OSS repos scanned</span>.
            </p>
          </ScrollReveal>
        </div>
      </section>

      <section className="border-b border-border">
        <div className="mx-auto max-w-4xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-10 text-center">
              <h2 className="text-3xl font-bold md:text-4xl">See It in Action</h2>
              <p className="mt-3 text-muted-foreground">
                Install in seconds. Get actionable findings with dollar-value impact estimates.
              </p>
            </div>
          </ScrollReveal>
          <ScrollReveal delay={0.1}>
            <HeroTerminal className="shadow-2xl shadow-primary/5" />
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

      <section id="pricing" className="border-b border-border">
        <div className="mx-auto max-w-5xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Simple, Transparent Pricing</h2>
              <p className="mt-3 text-muted-foreground">
                All paid tiers include every engine. Upgrade to Enterprise for unlimited scans and CI/CD integration.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-8 md:grid-cols-2">
            <ScrollReveal>
              <Card className="glass h-full flex flex-col">
                <CardHeader>
                  <CardTitle className="text-xl">Pay-as-you-Go</CardTitle>
                  <div className="mt-2 flex items-end gap-1">
                    <span className="text-4xl font-bold tabular-nums">${CREDIT_BASE_PRICE}</span>
                    <span className="text-muted-foreground mb-1"> / scan</span>
                  </div>
                  <CardDescription className="mt-2">
                    Full precision scanning. All 22 DFA + 5 SSA engines included. No subscription required.
                  </CardDescription>
                  <div className="mt-4 overflow-hidden rounded-lg border border-border/60 bg-muted/30">
                    <div className="flex items-center justify-between border-b border-border/50 bg-muted/40 px-4 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Volume bundles
                      </p>
                      <p className="text-[10px] text-muted-foreground/70">
                        Credits never expire
                      </p>
                    </div>
                    <ul className="divide-y divide-border/40">
                      {CREDIT_BUNDLES.filter((b) => b.size > 1).map((b) => (
                        <li
                          key={b.size}
                          className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-2.5 text-sm"
                        >
                          <span className="font-semibold tabular-nums text-foreground">
                            {b.size} credits
                          </span>
                          <span className="text-right tabular-nums text-muted-foreground">
                            <span className="font-medium text-foreground">${b.price}</span>
                            <span className="mx-1.5 text-muted-foreground/40">&middot;</span>
                            {b.perScan}/scan
                          </span>
                          <Badge
                            variant="success"
                            className="shrink-0 px-2 py-0 text-[10px] font-semibold tabular-nums"
                          >
                            {b.discount}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col flex-1">
                  <ul className="space-y-2.5 flex-1">
                    {CREDITS_FEATURES.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                        <span className="text-muted-foreground">{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button variant="outline" size="lg" className="mt-6 w-full cursor-pointer" asChild>
                    <Link href="/sign-up">
                      Start with ${CREDIT_BASE_PRICE}
                      <ChevronRight aria-hidden="true" className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </ScrollReveal>

            <ScrollReveal delay={0.1}>
              <Card className="relative h-full flex flex-col border-primary/50 glow-md">
                <div className="absolute -top-3 right-6">
                  <Badge className="bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
                    MOST POPULAR
                  </Badge>
                </div>
                <CardHeader>
                  <CardTitle className="text-xl">Enterprise</CardTitle>
                  <div className="mt-2 flex items-end gap-1">
                    <span className="text-4xl font-bold tabular-nums">${ENTERPRISE_MONTHLY_USD}</span>
                    <span className="text-muted-foreground mb-1"> / month</span>
                  </div>
                  <CardDescription className="mt-2">
                    Unlimited scans, all CI/CD features, 30-day offline JWT. Enterprise precision that pays for itself.
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col flex-1">
                  <p className="mb-3 text-xs font-medium text-muted-foreground">
                    Everything in Pay-as-you-Go, plus:
                  </p>
                  <ul className="space-y-2.5 flex-1">
                    {ENTERPRISE_EXTRAS.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <span className="text-foreground">{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button size="lg" className="mt-6 w-full cursor-pointer" asChild>
                    <Link href="/sign-up">
                      Start Enterprise Trial
                      <ChevronRight aria-hidden="true" className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </ScrollReveal>
          </div>

          <ScrollReveal>
            <p className="mt-10 text-center text-xs text-muted-foreground">
              Trap-corpus benchmark: 13,000+ synthetic traps &middot; 350+ OSS repos scanned &middot; 94.4% suppression &middot; {SHARED_TRUST_NUMBERS.precisionPercent} trap-corpus precision &middot; 96.53% trap-corpus recall
            </p>
          </ScrollReveal>
        </div>
      </section>

      <section className="mesh-gradient">
        <div className="mx-auto max-w-4xl px-4 py-20 text-center md:px-6 md:py-28">
          <ScrollReveal>
            <h2 className="text-3xl font-bold md:text-4xl">
              Stop Paying for Metric Explosions
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-muted-foreground md:text-lg">
              Start scanning in 30 seconds. Catch cardinality bombs before they reach production
              and save your team from 3 AM pages and surprise invoices.
            </p>
            <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
              <Button size="lg" asChild>
                <Link href="/sign-up">
                  Get Started
                  <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button variant="outline" size="lg" asChild>
                <a href="mailto:sales@metricguard.io">Talk to Sales</a>
              </Button>
            </div>
          </ScrollReveal>
        </div>
      </section>
    </>
  );
}
