import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Terminal,
  FileText,
  GitPullRequest,
  ShieldCheck,
  Layers,
  Cpu,
  Database,
  Cloud,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FlagRow } from "@/components/docs/flag-row";
import { TocSidebar, type TocEntry } from "@/components/docs/toc-sidebar";
import { SCAN_FLAG_GROUPS, ENV_VARS } from "./_data/scan-flags";

export const metadata: Metadata = {
  title: "Documentation — MetricGuard",
  description:
    "Complete reference for the MetricGuard CLI: install, scan flags, output formats, CI/CD integration, suppression, configuration, and troubleshooting.",
};

const TOC: TocEntry[] = [
  { id: "quickstart", label: "Quickstart" },
  { id: "how-it-works", label: "How it works" },
  { id: "platforms", label: "Supported platforms" },
  { id: "live-api", label: "Live API integration (Enterprise)" },
  { id: "install", label: "Install & requirements" },
  { id: "cli-reference", label: "CLI reference" },
  { id: "scan-flags", label: "scan flag reference" },
  { id: "output-formats", label: "Output formats" },
  { id: "ci-cd", label: "CI/CD integration" },
  { id: "suppression", label: "Suppression & baselines" },
  { id: "precision", label: "Precision controls" },
  { id: "config", label: "Configuration file" },
  { id: "env-vars", label: "Environment variables" },
  { id: "performance", label: "Performance & caching" },
  { id: "troubleshooting", label: "Troubleshooting" },
];

const PLATFORM_GROUPS: { title: string; description: string; items: string[] }[] = [
  {
    title: "Cloud-native monitoring",
    description: "Hyperscaler metric / logging APIs and serverless instrumentation.",
    items: [
      "AWS CloudWatch",
      "AWS X-Ray",
      "AWS Lambda Powertools",
      "Azure Monitor / Application Insights",
      "GCP Cloud Monitoring",
      "Cloudflare Analytics Engine",
    ],
  },
  {
    title: "Metric stores & TSDBs",
    description: "Backend stores where time-series end up.",
    items: ["Prometheus", "InfluxDB", "Graphite", "QuestDB", "Wavefront (Tanzu)"],
  },
  {
    title: "APM & vendor observability",
    description: "Commercial APM and observability platforms.",
    items: [
      "Datadog",
      "New Relic",
      "Dynatrace",
      "Splunk / SignalFx",
      "Honeycomb",
      "AppDynamics",
      "Instana",
      "Elastic APM",
      "Sentry",
    ],
  },
  {
    title: "Instrumentation libraries",
    description: "SDKs and standards used inside application code.",
    items: [
      "OpenTelemetry",
      "OpenCensus",
      "OpenTracing",
      "Micrometer",
      "Dropwizard Metrics",
      "MicroProfile Metrics",
      "Kamon",
    ],
  },
  {
    title: "Protocols & agents",
    description: "Wire-format protocols and metric forwarders.",
    items: ["StatsD", "Telegraf"],
  },
  {
    title: "Product analytics & event platforms",
    description:
      "Event-shaped sinks where high-cardinality user properties cause the same Denial-of-Wallet pattern.",
    items: ["Mixpanel", "Amplitude", "Segment", "PostHog", "LaunchDarkly", "k6", "Axiom"],
  },
];

function CodeBlock({ children }: { children: React.ReactNode }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-border/50 bg-[#0a0e14] p-4 font-mono text-xs leading-relaxed text-foreground/90">
      <code>{children}</code>
    </pre>
  );
}

function SectionHeading({ id, kicker, title, children }: { id: string; kicker?: string; title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-6 scroll-mt-24" id={id}>
      {kicker && (
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-primary/80">
          {kicker}
        </p>
      )}
      <h2 className="text-2xl font-bold tracking-tight md:text-3xl">{title}</h2>
      {children && <div className="mt-3 max-w-2xl text-sm text-muted-foreground md:text-base">{children}</div>}
    </header>
  );
}

export default function DocsPage() {
  return (
    <>
      <section className="relative overflow-hidden mesh-gradient border-b border-border">
        <div className="mx-auto max-w-6xl px-4 pb-12 pt-16 md:px-6 md:pb-16 md:pt-20">
          <Badge variant="default" className="mb-4">
            Documentation
          </Badge>
          <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">
            MetricGuard Documentation
          </h1>
          <p className="mt-4 max-w-3xl text-lg text-muted-foreground">
            A complete reference for installing, running, and integrating the MetricGuard
            scanner. The CLI flag tables below are kept in sync with the same argparse definitions
            that drive{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              metricguard --help
            </code>
            , so this page and the binary stay in lockstep across releases.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button size="sm" asChild>
              <a href="#quickstart">
                Quickstart
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href="/faq">Read the FAQ</Link>
            </Button>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 py-12 md:px-6 md:py-16 lg:grid lg:grid-cols-[1fr_220px] lg:gap-10">
        <article className="min-w-0 space-y-20">
          <section>
            <SectionHeading id="quickstart" kicker="Getting started" title="Quickstart">
              Three commands take a repository from zero to a CI-enforced cardinality gate.
            </SectionHeading>
            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: Terminal,
                  title: "Install",
                  cmd: "pip install metricguard==1.0.0",
                  body:
                    "Pure-Python install with optional bundled native engines. Supports macOS (including Apple Silicon), Linux (x86_64 and ARM64), and Windows.",
                },
                {
                  icon: FileText,
                  title: "Scan",
                  cmd: "metricguard scan .",
                  body:
                    "Dispatches the appropriate scanner per language. Parallel by default; worker count auto-tunes from available CPU and memory.",
                },
                {
                  icon: ShieldCheck,
                  title: "Gate CI",
                  cmd: "metricguard scan . --fail-on high",
                  body:
                    "Returns a non-zero exit code on any high-severity finding. Drop-in for GitHub Actions, GitLab, Jenkins, Azure DevOps, or any pipeline.",
                },
              ].map((step) => (
                <Card key={step.title} className="glass">
                  <CardHeader>
                    <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <step.icon className="h-4 w-4" />
                    </div>
                    <CardTitle className="text-base">{step.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <code className="block rounded-md bg-[#0a0e14] px-3 py-2 font-mono text-xs text-muted-foreground">
                      {step.cmd}
                    </code>
                    <p className="mt-3 text-sm text-muted-foreground">{step.body}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>

          <section>
            <SectionHeading id="how-it-works" kicker="Architecture" title="How MetricGuard works">
              The scanner is a five-layer pipeline. Each layer narrows the funnel and contributes
              a different class of evidence, so every reported finding is the intersection of
              multiple independent proofs.
            </SectionHeading>

            <div className="space-y-4">
              {[
                {
                  icon: FileText,
                  badge: "Layer 1",
                  title: "Semgrep pattern matching",
                  body:
                    "Forward-scan candidate detection across all 22 languages, driven by 2,063 rules (about 245 AST patterns plus 1,818 generic-mode regex matchers). Coverage is intentionally broad so that deeper layers always have material to evaluate. Runs in parallel at roughly one second per 1,000 files.",
                },
                {
                  icon: Layers,
                  badge: "Layer 2",
                  title: "DFA backward tracing",
                  body:
                    "Twenty-two DFA engines (twelve tree-sitter-wired at runtime; the rest native-parser or regex) walk each candidate variable backward through its file, searching for proof of boundedness — enum membership, switch/case branches, const assignment, ORM schema lookup, or membership in a known-bounded-name set. This layer eliminates the majority of false positives. Pure local execution, no I/O, ~30 ms per file.",
                },
                {
                  icon: Cpu,
                  badge: "Layer 3",
                  title: "SSA inter-procedural taint",
                  body:
                    "Five heavy engines build call graphs in static-single-assignment form and trace taint across function and module boundaries: Go (mg-go-ssa, 154+ sinks), TypeScript (TS Compiler API with full type resolution, ~113 sinks), C# (Roslyn, ~120 sinks), Java (Eclipse JDT, ~350 sinks), and Python (in-process AST). All five run concurrently as a prescan; findings validated by an SSA engine are held to a higher trust bar than DFA-only findings.",
                },
                {
                  icon: Cloud,
                  badge: "Layer 4",
                  title: "Infrastructure & cloud SDK scanners",
                  body:
                    "YAML, JSON, and TOML scanners for Prometheus rule files, OpenTelemetry collector configs, Telegraf, and CloudWatch EMF — plus proactive AWS, GCP, and Azure SDK scanners that fire even when Semgrep produces no candidates, because cloud SDK call shapes are stable enough to evaluate directly.",
                },
                {
                  icon: Sparkles,
                  badge: "Layer 5",
                  title: "Signal Quality & post-processing",
                  body:
                    "More than 80 heuristics partition findings into TRUE DANGER / NEEDS REVIEW / NOISE; the NR Source Resolver performs cross-function variable tracing on borderline cases; the FinOps calculator attaches an estimated monthly cost using real Datadog, CloudWatch, Prometheus, and GCP pricing; CODEOWNERS routes each finding to the responsible team; baseline suppression hides legacy debt. The output of this layer is the report.",
                },
              ].map((layer) => (
                <Card key={layer.badge} className="glass">
                  <CardHeader>
                    <div className="flex items-start gap-4">
                      <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <layer.icon className="h-5 w-5" />
                      </div>
                      <div className="flex-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-primary/80">
                          {layer.badge}
                        </p>
                        <CardTitle className="mt-0.5 text-base">{layer.title}</CardTitle>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">{layer.body}</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            <p className="mt-6 text-sm text-muted-foreground">
              Layer 1 finds, Layers 2–4 prove, Layer 5 ranks and reports. SSA-validated findings
              are never silently downgraded by DFA — see{" "}
              <a href="#precision" className="text-primary underline-offset-2 hover:underline">
                Precision controls
              </a>{" "}
              for how to influence the engine&apos;s behavior.
            </p>
          </section>

          <section>
            <SectionHeading
              id="platforms"
              kicker="Coverage"
              title="Supported platforms"
            >
              MetricGuard detects cardinality risks against the SDKs, protocols, and config
              formats used by every major observability platform. Detection happens at the right
              layer for each one — Semgrep + DFA for SDK call sites, SSA for cross-module wrapper
              chains, infra scanners for YAML / JSON / TOML configs, and dedicated cloud
              scanners for AWS / Azure / GCP.
            </SectionHeading>

            <div className="grid gap-4 md:grid-cols-2">
              {PLATFORM_GROUPS.map((group) => (
                <Card key={group.title} className="glass">
                  <CardHeader>
                    <CardTitle className="text-base">{group.title}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">{group.description}</p>
                  </CardHeader>
                  <CardContent>
                    <ul className="flex flex-wrap gap-1.5">
                      {group.items.map((item) => (
                        <li
                          key={item}
                          className="rounded-full border border-border/60 bg-muted/30 px-2.5 py-1 text-xs text-muted-foreground"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ))}
            </div>

            <p className="mt-6 text-sm text-muted-foreground">
              A platform not listed above? If it exposes any of the standard sink shapes &mdash;
              Counter, Histogram, Gauge, Tag, Dimension, or event property &mdash; the SSA
              engines most likely already cover it. Run{" "}
              <code className="font-mono text-xs">metricguard scan</code> with{" "}
              <code className="font-mono text-xs">--verbose</code> to confirm. To register an
              internal wrapper library as a first-class metric sink, see{" "}
              <a href="#precision" className="text-primary underline-offset-2 hover:underline">
                Precision controls
              </a>
              .
            </p>
          </section>

          <section>
            <SectionHeading id="live-api" kicker="Enterprise" title="Live API integration (Enterprise)">
              Enterprise tier replaces static cardinality and pricing heuristics with live values pulled directly from the customer&apos;s telemetry vendor. Each vendor requires both the Enterprise license and an explicit <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">MG_&lt;VENDOR&gt;_ENABLED=1</code> opt-in. By default every live provider is off, so an Enterprise customer who never sets the env vars sees the same outbound surface as a default Pay-as-you-Go scan.
            </SectionHeading>

            <div className="overflow-x-auto rounded-xl border border-border/50">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Vendor</th>
                    <th className="px-4 py-3 font-medium">Required env vars</th>
                    <th className="px-4 py-3 font-medium">Outbound URL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  <tr>
                    <td className="px-4 py-3 align-top">Datadog</td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">MG_DD_ENABLED</code>,{" "}
                      <code className="font-mono text-xs">MG_DD_API_KEY</code>,{" "}
                      <code className="font-mono text-xs">MG_DD_APP_KEY</code>,{" "}
                      <code className="font-mono text-xs">MG_DD_SITE</code>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">api.&#123;site&#125;/api/v2/metrics/&hellip;</code>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 align-top">Prometheus</td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">MG_PROM_ENABLED</code>,{" "}
                      <code className="font-mono text-xs">MG_PROM_URL</code>,{" "}
                      <code className="font-mono text-xs">MG_PROM_TOKEN</code> |{" "}
                      <code className="font-mono text-xs">MG_PROM_BASIC_AUTH</code>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">&#123;url&#125;/api/v1/query</code>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 align-top">AWS CloudWatch</td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">MG_AWS_ENABLED</code>,{" "}
                      <code className="font-mono text-xs">AWS_ACCESS_KEY_ID</code>,{" "}
                      <code className="font-mono text-xs">AWS_SECRET_ACCESS_KEY</code>,{" "}
                      <code className="font-mono text-xs">MG_AWS_COST_EXPLORER_ENABLED</code>{" "}
                      (chargeback, metered $0.01/query)
                    </td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">monitoring.&#123;region&#125;.amazonaws.com</code>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 align-top">GCP Cloud Monitoring</td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">MG_GCP_ENABLED</code>,{" "}
                      <code className="font-mono text-xs">GOOGLE_APPLICATION_CREDENTIALS</code>,{" "}
                      <code className="font-mono text-xs">MG_GCP_PROJECT_ID</code>{" "}
                      (optional)
                    </td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">monitoring.googleapis.com/v3/projects/&hellip;</code>
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3 align-top">Azure Monitor</td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">MG_AZ_ENABLED</code>,{" "}
                      <code className="font-mono text-xs">AZURE_TENANT_ID</code>,{" "}
                      <code className="font-mono text-xs">AZURE_CLIENT_ID</code>,{" "}
                      <code className="font-mono text-xs">AZURE_CLIENT_SECRET</code>,{" "}
                      <code className="font-mono text-xs">AZURE_SUBSCRIPTION_ID</code>,{" "}
                      <code className="font-mono text-xs">MG_AZ_RESOURCE_URI</code>,{" "}
                      <code className="font-mono text-xs">MG_AZ_RATE</code>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <code className="font-mono text-xs">management.azure.com&#123;resource&#125;/&hellip;/metrics</code>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p className="mt-4 text-sm text-muted-foreground">
              When a live provider returns no data (auth failure, rate limit, network error, missing metric), the scan falls back to static heuristics for that finding and surfaces{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">cardinality_source: &quot;live_provider_no_data&quot;</code>{" "}
              in the JSON output. The scan never crashes on a provider error.
            </p>
          </section>

          <section>
            <SectionHeading id="install" kicker="Setup" title="Install & requirements">
              MetricGuard ships as a single Python package with optional native helpers.
            </SectionHeading>

            <div className="space-y-4">
              <div>
                <h3 className="mb-2 text-base font-semibold">Standard install</h3>
                <CodeBlock>{`# Requires Python 3.11+
pip install metricguard==1.0.0

metricguard --version
metricguard health`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Optional native engines</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>
                    <span className="text-foreground">Go SSA</span> — bundled binary{" "}
                    <code className="font-mono text-xs">mg-go-ssa</code>; falls back gracefully if
                    missing.
                  </li>
                  <li>
                    <span className="text-foreground">TypeScript SSA</span> — needs Node.js 18+
                    and a project <code className="font-mono text-xs">tsconfig.json</code>.
                  </li>
                  <li>
                    <span className="text-foreground">C# SSA</span> — needs the .NET 10 runtime;
                    bundled <code className="font-mono text-xs">mg-cs-ssa</code> otherwise.
                  </li>
                  <li>
                    <span className="text-foreground">Java SSA</span> — needs JDK 21+; bundled{" "}
                    <code className="font-mono text-xs">mg-java-ssa.jar</code>.
                  </li>
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">
                  Missing any of the above logs a warning — the scan continues with the engines
                  that are available.
                </p>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="cli-reference" kicker="Reference" title="CLI reference">
              The CLI is structured as a single root command with four subcommands.
            </SectionHeading>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">metricguard --version</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Prints the installed CLI version. Use this in CI logs to confirm the binary
                    pinned by your container.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">metricguard scan</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    The main scan command. Outputs table, JSON, SARIF, or JUnit XML; generates
                    executive Cardinality Risk Reports; integrates with CI/CD via{" "}
                    <code className="font-mono text-xs">--diff</code>,{" "}
                    <code className="font-mono text-xs">--policy</code>, and{" "}
                    <code className="font-mono text-xs">--baseline</code>. Full flag table below.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">
                    metricguard rules explain &lt;RULE_ID&gt;
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Explains a single rule with severity, archetype, and a before/after fix
                    example.
                  </p>
                  <CodeBlock>{`metricguard rules explain MG-PY-001`}</CodeBlock>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">metricguard health</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Dependency self-check: Semgrep, tree-sitter parsers, Node.js, and the Go /
                    Java / .NET SSA binaries. Run this first when triaging a failed install.
                  </p>
                </CardContent>
              </Card>
            </div>
          </section>

          <section>
            <SectionHeading id="scan-flags" kicker="metricguard scan" title="scan flag reference">
              Every flag is grouped by purpose. Help text is mirrored from the live argparse
              definitions in the CLI binary.
            </SectionHeading>

            <div className="space-y-10">
              {SCAN_FLAG_GROUPS.map((group) => (
                <div key={group.id} id={`flags-${group.id}`} className="scroll-mt-24">
                  <h3 className="text-lg font-semibold">{group.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{group.description}</p>
                  <div className="mt-4 rounded-xl border border-border/50 bg-card/30 px-5 py-2">
                    {group.flags.map((flag) => (
                      <FlagRow
                        key={flag.flag}
                        flag={flag.flag}
                        defaultValue={flag.default}
                        enterpriseOnly={flag.enterpriseOnly}
                      >
                        {flag.help}
                      </FlagRow>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <SectionHeading id="output-formats" kicker="Outputs" title="Output formats">
              Pick the renderer that matches your downstream tool.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">Table (default)</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Human-readable, color-coded, written to stdout. Honors{" "}
                  <code className="font-mono text-xs">NO_COLOR</code> for non-TTY environments.
                </p>
                <CodeBlock>{`metricguard scan .`}</CodeBlock>
              </div>

              <div>
                <h3 className="text-base font-semibold">JSON</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Machine-readable structured findings. Used by the SaaS dashboard and any custom
                  pipeline.
                </p>
                <CodeBlock>{`metricguard scan . --format json --output report.json`}</CodeBlock>
              </div>

              <div>
                <h3 className="text-base font-semibold">SARIF (GitHub Code Scanning)</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  SARIF 2.1.0 with edition info, scan tier, and engine validation per finding.
                  Upload via the official <code className="font-mono text-xs">github/codeql-action/upload-sarif</code> action.
                </p>
                <CodeBlock>{`metricguard scan . --format sarif --output results.sarif`}</CodeBlock>
              </div>

              <div>
                <h3 className="text-base font-semibold">JUnit XML</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Test-style XML for Jenkins, GitLab, and Azure DevOps trend dashboards. Each
                  finding becomes a failing testcase.
                </p>
                <CodeBlock>{`metricguard scan . --format junit --output results.xml`}</CodeBlock>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="ci-cd" kicker="Pipelines" title="CI/CD integration">
              Drop MetricGuard into any CI system in under five minutes.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="mb-2 flex items-center gap-2 text-base font-semibold">
                  <GitPullRequest className="h-4 w-4 text-primary" /> GitHub Actions
                </h3>
                <CodeBlock>{`# .github/workflows/metricguard.yml
name: MetricGuard
on: [pull_request]
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - run: pip install metricguard==1.0.0
      - run: metricguard scan . \\
            --diff origin/main \\
            --format sarif \\
            --output mg.sarif \\
            --pr-comment-file pr.md \\
            --fail-on high
      - uses: github/codeql-action/upload-sarif@v3
        with: { sarif_file: mg.sarif }`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">GitLab CI</h3>
                <CodeBlock>{`# .gitlab-ci.yml
metricguard:
  image: python:3.12-slim
  script:
    - pip install metricguard==1.0.0
    - metricguard scan . --format junit --output results.xml --fail-on high
  artifacts:
    when: always
    reports:
      junit: results.xml`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Jenkins</h3>
                <CodeBlock>{`pipeline {
  agent any
  stages {
    stage('MetricGuard') {
      steps {
        sh 'pip install metricguard==1.0.0'
        sh 'metricguard scan . --format junit --output results.xml --fail-on high'
        junit 'results.xml'
      }
    }
  }
}`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Pre-commit hook</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Scan only files staged for commit so feedback is local and fast.
                </p>
                <CodeBlock>{`# .git/hooks/pre-commit (or use the pre-commit framework)
metricguard scan . --staged --fail-on high`}</CodeBlock>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="suppression" kicker="Triage" title="Suppression & baselines">
              Three layers, increasing in scope.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">Inline suppression</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Add a comment on the flagged line or the line above. Both{" "}
                  <code className="font-mono text-xs"># metricguard:ignore</code> and{" "}
                  <code className="font-mono text-xs"># noqa: MG-*</code> are honored across every
                  language.
                </p>
                <CodeBlock>{`counter.labels(user_id=request.user.id).inc()  # metricguard:ignore`}</CodeBlock>
              </div>

              <div>
                <h3 className="text-base font-semibold">Baseline (legacy debt)</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Snapshot today&apos;s findings, then only fail on new ones. Fingerprints are
                  line-agnostic and survive refactors.
                </p>
                <CodeBlock>{`# First run on a legacy repo
metricguard scan . --create-baseline --baseline metricguard-baseline.json

# Every subsequent run
metricguard scan . --baseline metricguard-baseline.json --fail-on high`}</CodeBlock>
              </div>

              <div>
                <h3 className="text-base font-semibold">Policy gates</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Define cost budgets, severity gates, and per-team rules in{" "}
                  <code className="font-mono text-xs">metricguard-policy.yml</code>.
                </p>
                <CodeBlock>{`# metricguard-policy.yml
max_cost_per_pr_usd: 500
fail_on: high
max_new_findings: 10
scopes:
  - path: services/billing/**
    severity: critical
  - team: "@platform-observability"
    max_cost_per_pr_usd: 200`}</CodeBlock>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="precision" kicker="Tuning" title="Precision controls">
              Three mechanisms shape detection on a given codebase: registering internal wrapper
              libraries as first-class metric sinks, exposing data-model enums to the ORM Schema
              Registry, and overriding the Signal Quality classifier when needed.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="mb-2 flex items-center gap-2 text-base font-semibold">
                  <Database className="h-4 w-4 text-primary" /> Custom sinks for wrapper libraries
                </h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  If your team has an internal wrapper around Prometheus / OpenTelemetry / Datadog,
                  point the SSA engines at it. They&apos;ll then treat your wrapper APIs as
                  first-class metric sinks and trace taint through them across module boundaries.
                </p>
                <CodeBlock>{`# metricguard.yml
go:
  extra_sink_packages:
    - github.com/myorg/internal-metrics
    - github.com/myorg/observability/wrapper

csharp:
  extra_sink_namespaces:
    - MyOrg.Telemetry
    - MyOrg.Observability

java:
  extra_sink_packages:
    - com.myorg.metrics
    - com.myorg.observability.wrapper`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">ORM Schema Registry</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  When MetricGuard finds a Prisma schema, GORM struct tags, JPA{" "}
                  <code className="font-mono text-xs">@Enumerated</code> annotations, or EF Core
                  model types, it loads them as a bounded-value source of truth. A finding on{" "}
                  <code className="font-mono text-xs">order.status</code> is suppressed with a
                  &ldquo;proven bounded by ORM schema&rdquo; reason if your schema declares it as
                  an enum. No configuration required — drop your schema files anywhere in the
                  scanned tree and the registry picks them up automatically.
                </p>
                <p className="text-xs text-muted-foreground">
                  Supported: Prisma (
                  <code className="font-mono text-[11px]">schema.prisma</code>), GORM (Go struct
                  tags), JPA (
                  <code className="font-mono text-[11px]">@Enumerated</code>,{" "}
                  <code className="font-mono text-[11px]">enum</code> classes), and EF Core (
                  <code className="font-mono text-[11px]">DbContext</code> + enum properties).
                </p>
              </div>

              <div>
                <h3 className="mb-2 flex items-center gap-2 text-base font-semibold">
                  <Sparkles className="h-4 w-4 text-primary" /> Signal Quality
                </h3>
                <p className="mb-3 text-sm text-muted-foreground">
                  Every finding is sorted into one of three buckets by the Signal Quality
                  classifier. The bucket drives whether the report shows it, whether the executive
                  Sprint Plan picks it up, and whether CI fails on it.
                </p>
                <div className="grid gap-3 md:grid-cols-3">
                  <Card className="glass">
                    <CardHeader>
                      <Badge variant="critical" className="w-fit text-[10px]">
                        TRUE DANGER
                      </Badge>
                      <CardTitle className="mt-2 text-sm">Fix this sprint</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-xs text-muted-foreground">
                        High-confidence chain of evidence: the value is unbounded and reaches a
                        metric sink. Counts toward Quick Wins and the Sprint Plan; gates CI when{" "}
                        <code className="font-mono text-[11px]">--fail-on high</code> is set.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="glass">
                    <CardHeader>
                      <Badge variant="default" className="w-fit text-[10px]">
                        NEEDS REVIEW
                      </Badge>
                      <CardTitle className="mt-2 text-sm">Human glance required</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-xs text-muted-foreground">
                        Plausible chain we couldn&apos;t fully prove (e.g. a parameter we
                        couldn&apos;t trace across a dynamic boundary). Surfaced in the report
                        with an explicit reason for the uncertainty.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="glass">
                    <CardHeader>
                      <Badge variant="success" className="w-fit text-[10px]">
                        NOISE
                      </Badge>
                      <CardTitle className="mt-2 text-sm">Suppressed</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-xs text-muted-foreground">
                        Provably bounded or not actually a metric call. Hidden from the report by
                        default. Audit them with{" "}
                        <code className="font-mono text-[11px]">--verbose</code> if you want to
                        review the engine&apos;s reasoning.
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="config" kicker="Config" title="Configuration file">
              Keep repo-level defaults in a checked-in <code className="font-mono text-xs">metricguard.yml</code>.
            </SectionHeading>

            <CodeBlock>{`# metricguard.yml
fail_on_severity: high

ignored_paths:
  - "**/node_modules/**"
  - "**/vendor/**"
  - "**/dist/**"

extend_ignored_dirs:
  - "third_party"

baseline_file: metricguard-baseline.json

python:
  monitored_functions: [labels, with_label_values]
  dangerous_keywords: [user_id, request_id, trace_id, email]

yaml:
  dangerous_label_keys: [user_id, customer_id, request_id]

go:
  extra_sink_packages: [github.com/myorg/internal-metrics]

csharp:
  extra_sink_namespaces: [MyOrg.Telemetry]

java:
  extra_sink_packages: [com.myorg.metrics]

edition:
  rich_output: true`}</CodeBlock>
          </section>

          <section>
            <SectionHeading
              id="env-vars"
              kicker="Environment"
              title="Environment variables"
            >
              Override defaults without changing the command line.
            </SectionHeading>

            <div className="overflow-x-auto rounded-xl border border-border/50">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Variable</th>
                    <th className="px-4 py-3 font-medium">Purpose</th>
                  </tr>
                </thead>
                <tbody>
                  {ENV_VARS.map((env) => (
                    <tr key={env.name} className="border-t border-border/40">
                      <td className="px-4 py-3 align-top">
                        <code className="font-mono text-xs text-primary">{env.name}</code>
                      </td>
                      <td className="px-4 py-3 align-top text-muted-foreground">{env.purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <SectionHeading id="performance" kicker="Speed" title="Performance & caching">
              How the scanner stays fast on a million-line monorepo, and the knobs to push it
              further.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="mb-2 text-base font-semibold">Worker auto-tuning</h3>
                <p className="text-sm text-muted-foreground">
                  Default workers ={" "}
                  <code className="font-mono text-xs">
                    max(2, min(CPU_cores, (RAM_GB &times; 0.75) / 3))
                  </code>
                  . On a 10-core 24 GB MacBook that&apos;s 6 workers with 25% headroom for the
                  IDE / OS. Override with{" "}
                  <code className="font-mono text-xs">--workers N</code> if you have a dedicated
                  CI runner.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Parallel SSA prescan</h3>
                <p className="text-sm text-muted-foreground">
                  All five SSA engines (Go, TypeScript, C#, Java, Python) run concurrently in a{" "}
                  <code className="font-mono text-xs">ThreadPoolExecutor(max_workers=3)</code>{" "}
                  before the per-file worker pool starts. On a polyglot monorepo this overlaps
                  the heaviest analyzers instead of running them serially.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">SSA module cache</h3>
                <p className="text-sm text-muted-foreground">
                  SSA prescans cache their findings + module summaries (v2 schema) at{" "}
                  <code className="font-mono text-xs">~/.metricguard/cache/</code>, keyed by
                  module fingerprint. On unchanged code the cache hit is instant; engine globals
                  are deserialized so cache-hit and cache-miss output is identical.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Per-engine timeouts</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>
                    <span className="text-foreground">Semgrep:</span> 60s per file (hard).
                  </li>
                  <li>
                    <span className="text-foreground">TypeScript type checker:</span> 15s per
                    project.
                  </li>
                  <li>
                    <span className="text-foreground">Git diff:</span> 30s.
                  </li>
                  <li>
                    <span className="text-foreground">Go SSA:</span> 14400s per module by default
                    (override with{" "}
                    <code className="font-mono text-xs">--ssa-timeout</code>); internal
                    sub-budgets cap individual trace operations at 10s.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Memory budget</h3>
                <p className="text-sm text-muted-foreground">
                  Files larger than 1 MiB are skipped with an OOM-guard log line. Symlinks are
                  not followed. Three-stage file discovery prunes excluded directories before
                  they ever hit the worker pool.
                </p>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="troubleshooting" kicker="Help" title="Troubleshooting">
              Common pitfalls and how to recover.
            </SectionHeading>

            <ul className="space-y-4 text-sm text-muted-foreground">
              <li>
                <p className="font-medium text-foreground">
                  &ldquo;tree-sitter&rdquo; wheel fails to install on ARM64 Linux
                </p>
                <p className="mt-1">
                  Older base images may lack a prebuilt wheel. Use{" "}
                  <code className="font-mono text-xs">python:3.12-slim-bookworm</code> or newer,
                  or fall back to Semgrep-only mode by setting{" "}
                  <code className="font-mono text-xs">MG_NO_DEEP_SCAN=1</code>.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">Semgrep version conflicts on EC2 ARM64</p>
                <p className="mt-1">
                  Pin <code className="font-mono text-xs">semgrep&lt;1.158.0</code> while the
                  upstream wheel is fixed. The CLI logs the active Semgrep version on{" "}
                  <code className="font-mono text-xs">--verbose</code>.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">Go SSA times out on a monorepo</p>
                <p className="mt-1">
                  Increase the per-module budget with{" "}
                  <code className="font-mono text-xs">--ssa-timeout 18000</code> (18,000s) or set{" "}
                  <code className="font-mono text-xs">MG_NO_DEEP_SCAN=1</code> for an emergency
                  pass while you triage.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">
                  Java SSA can&apos;t resolve a third-party class
                </p>
                <p className="mt-1">
                  Append your Maven/Gradle classpath via{" "}
                  <code className="font-mono text-xs">MG_JAVA_CLASSPATH</code> so the analyzer can
                  see external bytecode.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">CI exits 0 even though I see findings</p>
                <p className="mt-1">
                  By default, scans don&apos;t fail builds. Add{" "}
                  <code className="font-mono text-xs">--fail-on high</code> (or set{" "}
                  <code className="font-mono text-xs">fail_on_severity</code> in{" "}
                  <code className="font-mono text-xs">metricguard.yml</code>) to gate the pipeline.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">
                  TypeScript SSA reports &ldquo;tsconfig not found&rdquo;
                </p>
                <p className="mt-1">
                  The TS SSA engine walks up from each scanned file looking for{" "}
                  <code className="font-mono text-xs">package.json</code> or{" "}
                  <code className="font-mono text-xs">tsconfig.json</code>. If your repo uses a
                  non-standard layout, point it at the right root by passing the directory that
                  contains the config to <code className="font-mono text-xs">metricguard scan</code>.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">
                  An internal wrapper library isn&apos;t getting flagged
                </p>
                <p className="mt-1">
                  Add it to{" "}
                  <code className="font-mono text-xs">go.extra_sink_packages</code> /{" "}
                  <code className="font-mono text-xs">csharp.extra_sink_namespaces</code> /{" "}
                  <code className="font-mono text-xs">java.extra_sink_packages</code> in{" "}
                  <code className="font-mono text-xs">metricguard.yml</code>. See the{" "}
                  <a
                    href="#precision"
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    Precision controls
                  </a>{" "}
                  section.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">
                  License JWT expired and CI is offline
                </p>
                <p className="mt-1">
                  Enterprise JWTs are valid 30 days with a 7-day grace period after expiry — the
                  CLI keeps scanning during the grace window and only blocks after day 37.
                  Refresh the token from the dashboard and the cache at{" "}
                  <code className="font-mono text-xs">~/.metricguard/license.jwt</code>{" "}
                  re-validates automatically.
                </p>
              </li>
              <li>
                <p className="font-medium text-foreground">
                  Output JSON is missing the <code className="font-mono text-xs">ssa_engines</code> block on cache hit
                </p>
                <p className="mt-1">
                  The v2 cache schema preserves engine summaries on hit, so this shouldn&apos;t
                  happen on current builds. If you see it, run with{" "}
                  <code className="font-mono text-xs">--verbose</code> and clear{" "}
                  <code className="font-mono text-xs">~/.metricguard/cache/</code>; please file
                  an issue with the verbose log.
                </p>
              </li>
            </ul>
          </section>

          <section className="rounded-2xl border border-border/50 bg-muted/20 p-8 text-center">
            <h2 className="text-2xl font-bold">Still have questions?</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm text-muted-foreground">
              The FAQ covers concepts, pricing, privacy, and triage workflows in plain English.
            </p>
            <Button className="mt-5" asChild>
              <Link href="/faq">
                Read the FAQ
                <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </section>
        </article>

        <TocSidebar entries={TOC} />
      </div>
    </>
  );
}
