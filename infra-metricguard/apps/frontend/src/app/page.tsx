import type { Metadata } from "next";
import Link from "next/link";
import {
  Shield,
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
import { Separator } from "@/components/ui/separator";
import { ScrollReveal } from "@/components/landing/scroll-reveal";
import { HeroTerminal } from "@/components/landing/hero-terminal";
import { MobileNav } from "@/components/landing/mobile-nav";

export const metadata: Metadata = {
  title: "MetricGuard \u2014 Stop Denial of Wallet Before Production",
  description:
    "Shift-left FinOps scanner that detects metric cardinality explosions across 22 languages. 1,910+ Semgrep rules, 22 DFA + 5 SSA engines, 96% success rate. Free and open source.",
  openGraph: {
    title: "MetricGuard \u2014 Stop Denial of Wallet Before Production",
    description:
      "Detect metric cardinality explosions before they reach production. 22 languages, 1,910+ rules, $0 to start.",
  },
};

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

const STATS_ROW1 = [
  { value: "22", label: "Languages" },
  { value: "1,910+", label: "Semgrep Rules" },
  { value: "25,000+", label: "Real Cardinality Explosion Cases" },
  { value: "96%", label: "Precision" },
  { value: "96.3%", label: "FP Suppression Rate" },
];

const STATS_ROW2 = [
  { value: "22", label: "DFA Engines" },
  { value: "5", label: "SSA Deep Taint Analyzers" },
  { value: "248", label: "OSS Repos Validated" },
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
    command: "# Add to CI \u2192 block bad merges",
    description: "GitHub Action, GitLab CI, or any pipeline. SARIF output for Code Scanning alerts.",
  },
];

const FEATURES = [
  {
    icon: Globe,
    title: "22 Languages",
    description:
      "Go, Python, TypeScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, and more.",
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
      "Every finding includes estimated monthly cost impact using real platform pricing \u2014 Datadog, CloudWatch, Prometheus, GCP.",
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

const BASIC_FEATURES = [
  "1,910+ Semgrep rules across 22 languages",
  "22 DFA engines (tree-sitter backward tracing)",
  "Python SSA cross-module taint analysis",
  "Signal Quality Analysis (97.9% accuracy)",
  "Semantic Import Gate (96.3% FP suppression)",
  "YAML, JSON, TOML infra scanners",
  "AWS / GCP / Azure cloud SDK scanners",
  "ORM & Schema Awareness (Prisma, GORM, JPA, EF Core)",
  "SARIF output + GitHub Action with PR comments",
  "JUnit XML for Jenkins / GitLab / Azure DevOps",
  "Baseline suppression for legacy debt",
  "FinOps cost estimates (static pricing)",
  "Policy-as-Code governance",
  "CODEOWNERS integration & cost attribution",
  "500 files per scan (soft limit)",
  "1 monthly Deep Scan (Golden Token)",
];

const ENTERPRISE_EXTRAS = [
  "Unlimited files per scan",
  "Go SSA deep taint analysis (98.7% recall)",
  "TypeScript SSA (80+ sinks, async/await, ORM schema)",
  "C# Roslyn inter-procedural analysis (99% precision)",
  "Java JDT inter-procedural analysis (300+ sinks)",
  "Deep Scan engines always on (no token needed)",
  "SaaS dashboard with findings upload",
  "Jira / Slack scan alerting",
  "Air-gap support (30-day offline JWT)",
  "Enterprise Impact Calculator (live API)",
  "Compliance attestation (SOC 2 / ISO 27001)",
  "Priority support & SLA",
];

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
];

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      {/* ----------------------------------------------------------------- */}
      {/* Navbar                                                             */}
      {/* ----------------------------------------------------------------- */}
      <header className="sticky top-0 z-50 border-b border-[hsl(var(--border))]/50 bg-[hsl(var(--background))]/80 backdrop-blur-xl">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 md:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <Shield className="h-5 w-5 text-[hsl(var(--primary))]" />
            <span className="text-lg">MetricGuard</span>
          </Link>

          {/* Desktop nav */}
          <div className="hidden items-center gap-6 md:flex">
            <a href="#features" className="text-sm text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] transition-colors">
              Features
            </a>
            <a href="#pricing" className="text-sm text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] transition-colors">
              Pricing
            </a>
            <a
              href="https://github.com/Yossi-Cohen19/MetricGuard#readme"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] transition-colors"
            >
              Docs
            </a>
          </div>

          <div className="hidden items-center gap-3 md:flex">
            <Button variant="ghost" size="sm" asChild>
              <Link href="/sign-in">Log In</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/sign-up">
                Get Started
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>

          {/* Mobile nav */}
          <MobileNav />
        </nav>
      </header>

      {/* ----------------------------------------------------------------- */}
      {/* Hero                                                               */}
      {/* ----------------------------------------------------------------- */}
      <section className="relative overflow-hidden mesh-gradient">
        <div className="mx-auto max-w-6xl px-4 pb-16 pt-20 text-center md:px-6 md:pb-24 md:pt-28 lg:pt-32">
          <Badge variant="success" className="mb-6 px-3 py-1">
            Now scanning 22 languages
          </Badge>

          <h1 className="mx-auto max-w-4xl text-4xl font-extrabold tracking-tight md:text-5xl lg:text-6xl">
            Stop Metric Cardinality Explosions{" "}
            <span className="bg-gradient-to-r from-[hsl(var(--primary))] to-[hsl(217,91%,75%)] bg-clip-text text-transparent">
              Before Production
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-lg text-[hsl(var(--muted-foreground))] md:text-xl">
            One unbounded label can cost{" "}
            <span className="font-semibold text-[hsl(var(--foreground))]">$47,000/month</span>.
            MetricGuard catches Denial-of-Wallet issues in your CI pipeline &mdash;
            across Prometheus, Datadog, OTel, CloudWatch, and 10+ more platforms.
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
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* Problem Statement                                                  */}
      {/* ----------------------------------------------------------------- */}
      <section className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="text-center">
              <h2 className="text-3xl font-bold md:text-4xl">
                One Line of Code.{" "}
                <span className="text-red-400">$47,000/month.</span>
              </h2>
              <p className="mx-auto mt-4 max-w-2xl text-[hsl(var(--muted-foreground))]">
                When a runtime value like a user ID, UUID, or request path leaks into a metric label,
                it creates one time series per unique value. At scale, that is a cardinality explosion.
              </p>
            </div>
          </ScrollReveal>

          <ScrollReveal delay={0.15}>
            <div className="mt-12 grid gap-6 md:grid-cols-2">
              {/* Dangerous code */}
              <div className="overflow-hidden rounded-xl border border-red-500/20">
                <div className="flex items-center justify-between border-b border-[hsl(var(--border))]/50 bg-[#0d1117] px-4 py-2">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <Badge variant="critical" className="text-[10px]">UNBOUNDED</Badge>
                </div>
                <div className="bg-[#0a0e14] p-5 font-mono text-sm leading-relaxed">
                  <div className="text-[hsl(var(--muted-foreground))]"># Python &mdash; Prometheus</div>
                  <div className="mt-2 text-[hsl(var(--foreground))]">
                    counter.labels(
                  </div>
                  <div className="text-red-400">
                    {"    "}user_id=request.user.id{"  "}
                    <span className="text-red-400/60"># &larr; 1M users = 1M series</span>
                  </div>
                  <div className="text-[hsl(var(--foreground))]">).inc()</div>
                </div>
              </div>

              {/* Safe code */}
              <div className="overflow-hidden rounded-xl border border-emerald-500/20">
                <div className="flex items-center justify-between border-b border-[hsl(var(--border))]/50 bg-[#0d1117] px-4 py-2">
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-red-500/80" />
                    <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
                    <div className="h-3 w-3 rounded-full bg-green-500/80" />
                  </div>
                  <Badge variant="success" className="text-[10px]">BOUNDED</Badge>
                </div>
                <div className="bg-[#0a0e14] p-5 font-mono text-sm leading-relaxed">
                  <div className="text-[hsl(var(--muted-foreground))]"># Python &mdash; Prometheus</div>
                  <div className="mt-2 text-[hsl(var(--foreground))]">
                    counter.labels(
                  </div>
                  <div className="text-emerald-400">
                    {"    "}endpoint=&quot;/api/users&quot;{"  "}
                    <span className="text-emerald-400/60"># &larr; fixed, bounded value</span>
                  </div>
                  <div className="text-[hsl(var(--foreground))]">).inc()</div>
                </div>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* Stats Bar                                                          */}
      {/* ----------------------------------------------------------------- */}
      <section className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-6xl px-4 py-16 md:px-6">
          <ScrollReveal>
            <div className="glass rounded-2xl p-6 md:p-8">
              <div className="grid grid-cols-2 gap-6 md:grid-cols-5">
                {STATS_ROW1.map((stat) => (
                  <div key={stat.label} className="text-center">
                    <p className="text-3xl font-bold text-[hsl(var(--primary))] md:text-4xl">
                      {stat.value}
                    </p>
                    <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">{stat.label}</p>
                  </div>
                ))}
              </div>
              <div className="mt-6 border-t border-[hsl(var(--border))]/30 pt-6">
                <p className="mb-4 text-center text-xs font-medium uppercase tracking-wider text-[hsl(var(--muted-foreground))]/60">
                  Deep Scan Analysis (PRO)
                </p>
                <div className="grid grid-cols-3 gap-6">
                  {STATS_ROW2.map((stat) => (
                    <div key={stat.label} className="text-center">
                      <p className="text-2xl font-bold text-[hsl(var(--primary))] md:text-3xl">
                        {stat.value}
                      </p>
                      <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">{stat.label}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* Terminal Demo                                                      */}
      {/* ----------------------------------------------------------------- */}
      <section className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-4xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-10 text-center">
              <h2 className="text-3xl font-bold md:text-4xl">See It in Action</h2>
              <p className="mt-3 text-[hsl(var(--muted-foreground))]">
                Install in seconds. Get actionable findings with dollar-value impact estimates.
              </p>
            </div>
          </ScrollReveal>
          <ScrollReveal delay={0.1}>
            <HeroTerminal className="shadow-2xl shadow-[hsl(var(--primary))]/5" />
          </ScrollReveal>
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* How It Works                                                       */}
      {/* ----------------------------------------------------------------- */}
      <section className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <h2 className="text-3xl font-bold md:text-4xl">Three Steps to Zero Cardinality Debt</h2>
              <p className="mt-3 text-[hsl(var(--muted-foreground))]">
                From install to production-safe in under five minutes.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-6 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <ScrollReveal key={step.title} delay={i * 0.1}>
                <Card className="glass h-full">
                  <CardHeader>
                    <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[hsl(var(--primary))]/10 text-[hsl(var(--primary))]">
                      <step.icon className="h-5 w-5" />
                    </div>
                    <CardTitle className="text-lg">
                      <span className="mr-2 text-[hsl(var(--primary))]">{i + 1}.</span>
                      {step.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <code className="block rounded-md bg-[#0a0e14] px-3 py-2 font-mono text-xs text-[hsl(var(--muted-foreground))]">
                      {step.command}
                    </code>
                    <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">{step.description}</p>
                  </CardContent>
                </Card>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* Features                                                           */}
      {/* ----------------------------------------------------------------- */}
      <section id="features" className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <Badge variant="default" className="mb-4">Capabilities</Badge>
              <h2 className="text-3xl font-bold md:text-4xl">
                Enterprise-Grade Detection
              </h2>
              <p className="mt-3 text-[hsl(var(--muted-foreground))]">
                Multi-layer analysis that catches what linters and code review miss.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature, i) => (
              <ScrollReveal key={feature.title} delay={i * 0.06}>
                <Card className="glass h-full transition-shadow hover:glow-sm">
                  <CardHeader>
                    <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-[hsl(var(--primary))]/10 text-[hsl(var(--primary))]">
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

      {/* ----------------------------------------------------------------- */}
      {/* Pricing                                                            */}
      {/* ----------------------------------------------------------------- */}
      <section id="pricing" className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-5xl px-4 py-20 md:px-6 md:py-28">
          <ScrollReveal>
            <div className="mb-12 text-center">
              <h2 className="text-3xl font-bold md:text-4xl">Simple, Transparent Pricing</h2>
              <p className="mt-3 text-[hsl(var(--muted-foreground))]">
                Every feature included in both tiers. Upgrade for unlimited files and always-on Deep Scan.
              </p>
            </div>
          </ScrollReveal>

          <div className="grid gap-8 md:grid-cols-2">
            {/* Basic */}
            <ScrollReveal>
              <Card className="glass h-full">
                <CardHeader>
                  <CardTitle className="text-xl">Basic</CardTitle>
                  <div className="mt-2">
                    <span className="text-4xl font-bold">$99</span>
                    <span className="text-[hsl(var(--muted-foreground))]"> / month</span>
                  </div>
                  <CardDescription className="mt-2">
                    Full precision scanning with DFA engines, Python SSA, and Signal Quality. 93%+ precision out of the box.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2.5">
                    {BASIC_FEATURES.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--success))]" />
                        <span className="text-[hsl(var(--muted-foreground))]">{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button variant="outline" size="lg" className="mt-6 w-full" asChild>
                    <Link href="/sign-up">
                      Start Basic Trial
                      <ChevronRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </ScrollReveal>

            {/* Enterprise */}
            <ScrollReveal delay={0.1}>
              <Card className="relative h-full border-[hsl(var(--primary))]/50 glow-md">
                <div className="absolute -top-3 right-6">
                  <Badge className="bg-[hsl(var(--primary))] px-3 py-1 text-xs font-semibold text-[hsl(var(--primary-foreground))]">
                    MOST POPULAR
                  </Badge>
                </div>
                <CardHeader>
                  <CardTitle className="text-xl">Enterprise</CardTitle>
                  <div className="mt-2">
                    <span className="text-4xl font-bold">$999</span>
                    <span className="text-[hsl(var(--muted-foreground))]"> / month</span>
                  </div>
                  <CardDescription className="mt-2">
                    Unlimited files. 5 SSA taint engines always on. Air-gap compatible. Enterprise precision that pays for itself.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="mb-3 text-xs font-medium text-[hsl(var(--muted-foreground))]">
                    Everything in Basic, plus:
                  </p>
                  <ul className="space-y-2.5">
                    {ENTERPRISE_EXTRAS.map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--primary))]" />
                        <span className="text-[hsl(var(--foreground))]">{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button size="lg" className="mt-6 w-full" asChild>
                    <Link href="/sign-up">
                      Start Enterprise Trial
                      <ChevronRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </ScrollReveal>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* Platforms                                                          */}
      {/* ----------------------------------------------------------------- */}
      <section className="border-b border-[hsl(var(--border))]">
        <div className="mx-auto max-w-6xl px-4 py-12 md:px-6">
          <ScrollReveal>
            <p className="mb-6 text-center text-sm font-medium text-[hsl(var(--muted-foreground))]">
              Works with every major observability platform
            </p>
            <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
              {PLATFORMS.map((p) => (
                <span
                  key={p}
                  className="text-sm font-medium text-[hsl(var(--muted-foreground))]/70 transition-colors hover:text-[hsl(var(--foreground))]"
                >
                  {p}
                </span>
              ))}
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* ----------------------------------------------------------------- */}
      {/* Final CTA                                                          */}
      {/* ----------------------------------------------------------------- */}
      <section className="mesh-gradient">
        <div className="mx-auto max-w-4xl px-4 py-20 text-center md:px-6 md:py-28">
          <ScrollReveal>
            <h2 className="text-3xl font-bold md:text-4xl">
              Stop Paying for Metric Explosions
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-[hsl(var(--muted-foreground))] md:text-lg">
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

      {/* ----------------------------------------------------------------- */}
      {/* Footer                                                             */}
      {/* ----------------------------------------------------------------- */}
      <footer className="border-t border-[hsl(var(--border))]">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-4 py-10 md:flex-row md:justify-between md:px-6">
          <div className="flex items-center gap-2 text-sm text-[hsl(var(--muted-foreground))]">
            <Shield className="h-4 w-4 text-[hsl(var(--primary))]" />
            <span className="font-medium text-[hsl(var(--foreground))]">MetricGuard</span>
            <Separator orientation="vertical" className="mx-1 h-4" />
            <span>&copy; {new Date().getFullYear()}</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-[hsl(var(--muted-foreground))]">
            <a
              href="https://github.com/Yossi-Cohen19/MetricGuard"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[hsl(var(--foreground))] transition-colors"
            >
              GitHub
            </a>
            <a
              href="https://github.com/Yossi-Cohen19/MetricGuard#readme"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[hsl(var(--foreground))] transition-colors"
            >
              Documentation
            </a>
            <a href="#pricing" className="hover:text-[hsl(var(--foreground))] transition-colors">
              Pricing
            </a>
            <a href="mailto:sales@metricguard.io" className="hover:text-[hsl(var(--foreground))] transition-colors">
              Contact
            </a>
          </div>

          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            Built for platform engineers.
          </p>
        </div>
      </footer>
    </div>
  );
}
