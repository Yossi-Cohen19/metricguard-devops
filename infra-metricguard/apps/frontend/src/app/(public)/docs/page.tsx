import type { Metadata } from "next";
import Link from "next/link";
import { buildMarketingMetadata } from "@/lib/marketing/seo";
import {
  ArrowRight,
  Terminal,
  FileText,
  ShieldCheck,
  Database,
  Sparkles,
  KeyRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FlagRow } from "@/components/docs/flag-row";
import type { TocEntry } from "@/components/docs/toc-sidebar";
import { DocsShell } from "@/components/docs/docs-shell.client";
import { VendorTabs, type VendorTabSpec } from "@/components/docs/vendor-tabs.client";
import { DOCS_SECTION_MANIFEST } from "./_data/section-manifest";
import { SCAN_FLAG_GROUPS, ENV_VARS } from "./_data/scan-flags";
import { LIVE_API_VENDORS } from "./_data/live-api-vendors";
import { OUTPUT_FORMATS } from "./_data/output-formats";
import { CI_RECIPES } from "./_data/ci-recipes";
import { CodeBlock as CopyCodeBlock } from "@/components/docs/code-block.client";
import { TroubleshootAccordion } from "@/components/docs/troubleshoot-accordion.client";
import { TROUBLESHOOT_ITEMS } from "./_data/troubleshoot";
import { RulesTeaserGrid } from "@/components/docs/rules-teaser-grid";
import { BenchmarkChart } from "@/components/docs/benchmark-chart.client";
import { StickyGroupHeader } from "@/components/docs/sticky-group-header";
import { ConfigYamlExplainer } from "@/components/docs/config-yaml-explainer";
import { LayerDiagram } from "@/components/docs/layer-diagram";
import {
  IMPACT_ARCHETYPE_DEFAULTS,
  IMPACT_METHOD_VERIFIED_DATE,
  IMPACT_PRICING_ESTIMATES,
} from "@/lib/impact-methodology";

export const metadata: Metadata = buildMarketingMetadata('docs');

const TOC: TocEntry[] = [
  { id: "quickstart", label: "Quickstart" },
  { id: "how-it-works", label: "How it works" },
  { id: "platforms", label: "Supported platforms" },
  { id: "live-api", label: "Live API integration (Enterprise)" },
  { id: "roi-methodology", label: "ROI methodology" },
  { id: "install", label: "Install & requirements" },
  { id: "cli-reference", label: "CLI reference" },
  { id: "rules", label: "Rules by language" },
  { id: "scan-flags", label: "scan flag reference" },
  { id: "output-formats", label: "Output formats" },
  { id: "ci-cd", label: "CI/CD integration" },
  { id: "suppression", label: "Suppression & baselines" },
  { id: "precision", label: "Precision controls" },
  { id: "config", label: "Configuration file" },
  { id: "env-vars", label: "Environment variables" },
  { id: "performance", label: "CI performance & caching" },
  { id: "troubleshooting", label: "Troubleshooting" },
];

const PLATFORM_GROUPS: { title: string; description: string; items: string[] }[] = [
  {
    title: "Cloud-native monitoring",
    description: "Hyperscaler metric / logging APIs and serverless instrumentation.",
    items: [
      "AWS CloudWatch + EMF + CW-Agent",
      "AWS X-Ray",
      "Azure Monitor / Application Insights",
      "GCP Cloud Monitoring",
    ],
  },
  {
    title: "Metric stores & TSDBs",
    description: "Backend stores where time-series end up.",
    items: [
      "Prometheus",
      "VictoriaMetrics",
      "Thanos",
      "Cortex",
      "Mimir",
      "M3",
      "InfluxDB",
      "QuestDB",
      "Wavefront",
    ],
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
      "Micrometer",
      "Dropwizard Metrics",
      "Kamon",
      "go-kit",
      "prom-client (Node)",
      "prometheus-client (Python)",
      "prometheus-net",
      "rcrowley",
      "Tally",
    ],
  },
  {
    title: "Protocols & agents",
    description: "Wire-format protocols and metric forwarders.",
    items: [
      "StatsD",
      "DogStatsD",
      "Telegraf",
      "OTel Collector",
      "Grafana Agent",
      "nginx-lua-prometheus",
      "Kong plugins",
    ],
  },
  {
    title: "Product analytics & event platforms",
    description:
      "Event-shaped sinks where high-cardinality user properties cause the same Denial-of-Wallet pattern.",
    items: ["PostHog (non-metric paths suppressed)", "LaunchDarkly", "Axiom", "k6", "Statix"],
  },
];

function CodeBlock({ children }: { children: React.ReactNode }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-border/50 bg-[#0a0e14] p-4 font-mono text-xs leading-relaxed text-foreground/90">
      <code>{children}</code>
    </pre>
  );
}

const CI_SSA_EXPECTATIONS = [
  {
    language: "Go",
    sample: "Mimir, 1-file diff",
    firstRun: "145.5s",
    warmRun: "26.7s",
    cache: "GOMODCACHE, GOCACHE, prescan cache",
  },
  {
    language: "Java",
    sample: "Zipkin, 1-file diff",
    firstRun: "7.0s avg",
    warmRun: "4.2s avg",
    cache: "~/.m2/repository, prescan cache",
  },
  {
    language: "C#",
    sample: "prometheus-net, 1-file diff",
    firstRun: "4.2s avg",
    warmRun: "4.2s avg",
    cache: "~/.nuget/packages, DOTNET_ROOT, prescan cache",
  },
  {
    language: "TypeScript",
    sample: "jaeger-ui, 1-file diff",
    firstRun: "5.4s avg",
    warmRun: "4.2s avg",
    cache: "node_modules, npm cache, prescan cache",
  },
];

const CI_CACHE_SIZE_MEASUREMENTS = [
  {
    language: "Java",
    repo: "zipkin",
    directory: "~/.m2/repository",
    size: "207.7 MiB",
  },
  {
    language: "C#",
    repo: "prometheus-net",
    directory: "~/.nuget/packages",
    size: "853.0 MiB",
  },
  {
    language: "TypeScript",
    repo: "jaeger-ui",
    directory: "node_modules + ~/.npm",
    size: "784.0 MiB + 244.1 MiB",
  },
  {
    language: "MetricGuard",
    repo: "same runs",
    directory: "~/.metricguard/prescan_cache",
    size: "<0.1 MiB for these one-file diffs",
  },
];

const METRICGUARD_CLI_VERSION = "1.9.1";

const GITHUB_ACTIONS_CACHE_SNIPPET = `env:
  METRICGUARD_VERSION: "${METRICGUARD_CLI_VERSION}"

steps:
  - uses: actions/checkout@v4
    with: { fetch-depth: 0 }

  # Go SSA: module graph + build cache. Keyed by go.sum so dependency changes invalidate.
  - name: Cache Go modules and build cache
    if: \${{ hashFiles('**/go.sum') != '' }}
    uses: actions/cache@v4
    with:
      path: |
        ~/go/pkg/mod
        ~/.cache/go-build
      key: \${{ runner.os }}-mg-go-\${{ hashFiles('**/go.sum') }}
      restore-keys: |
        \${{ runner.os }}-mg-go-

  # Java SSA: Maven repository. Keyed by every pom.xml so reactor/dependency edits invalidate.
  - name: Cache Maven repository
    if: \${{ hashFiles('**/pom.xml') != '' }}
    uses: actions/cache@v4
    with:
      path: ~/.m2/repository
      key: \${{ runner.os }}-mg-m2-\${{ hashFiles('**/pom.xml') }}
      restore-keys: |
        \${{ runner.os }}-mg-m2-

  # C# SSA: NuGet packages. Keyed by project files and lock files.
  - name: Cache NuGet packages
    if: \${{ hashFiles('**/*.csproj', '**/packages.lock.json') != '' }}
    uses: actions/cache@v4
    with:
      path: ~/.nuget/packages
      key: \${{ runner.os }}-mg-nuget-\${{ hashFiles('**/*.csproj', '**/packages.lock.json') }}
      restore-keys: |
        \${{ runner.os }}-mg-nuget-

  # TypeScript SSA: package-manager cache plus installed graph for type resolution.
  - name: Cache Node dependency graph
    if: \${{ hashFiles('**/package-lock.json') != '' }}
    uses: actions/cache@v4
    with:
      path: |
        ~/.npm
        node_modules
        **/node_modules
      key: \${{ runner.os }}-mg-node-\${{ hashFiles('**/package-lock.json') }}
      restore-keys: |
        \${{ runner.os }}-mg-node-

  # MetricGuard SSA prescan: findings + module summaries. Key includes engine version,
  # repository, branch, and manifest hashes so stale analyzer output is not reused.
  - name: Cache MetricGuard SSA prescan
    uses: actions/cache@v4
    with:
      path: ~/.metricguard/prescan_cache
      key: \${{ runner.os }}-mg-prescan-\${{ env.METRICGUARD_VERSION }}-\${{ github.repository }}-\${{ github.ref_name }}-\${{ hashFiles('**/go.sum', '**/package-lock.json', '**/pom.xml', '**/*.csproj', '**/packages.lock.json', 'metricguard.yml') }}
      restore-keys: |
        \${{ runner.os }}-mg-prescan-\${{ env.METRICGUARD_VERSION }}-\${{ github.repository }}-

  - uses: actions/setup-python@v5
    with: { python-version: "3.12" }
  - run: pip install metricguard==\${{ env.METRICGUARD_VERSION }}
  - run: metricguard scan . --diff origin/main --workers 10 --format sarif --output mg.sarif --fail-on high`;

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
    <DocsShell
      sections={DOCS_SECTION_MANIFEST}
      toc={TOC}
      version={`v${METRICGUARD_CLI_VERSION}`}
      lastUpdated={new Date().toISOString()}
    >
      <>
          <section>
            <SectionHeading id="quickstart" kicker="Getting started" title="Quickstart">
              Install, activate, scan, and gate a repository with the same CLI used in CI.
            </SectionHeading>
            <div className="grid gap-4 md:grid-cols-4">
              {[
                {
                  icon: Terminal,
                  title: "Install",
                  cmd: "pip install metricguard==1.9.1",
                  body:
                    "Python package install with optional helper engines verified by metricguard health. Supports macOS, Linux, and Windows.",
                },
                {
                  icon: KeyRound,
                  title: "Activate",
                  cmd: "metricguard activate $MG_LICENSE_KEY",
                  body:
                    "Caches the signed Credits or Enterprise license JWT locally so scans can run without passing secrets on every command.",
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
            <div className="mt-4 flex items-center justify-center">
              <Link
                href="/demo"
                className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground/70 hover:text-primary"
              >
                Or try it without installing <span aria-hidden>→</span> <span className="text-primary">/demo</span>
              </Link>
            </div>
          </section>

          <section>
            <SectionHeading id="how-it-works" kicker="Architecture" title="How MetricGuard works">
              The scanner is a five-layer pipeline. Each layer narrows the funnel and contributes
              a different class of evidence, so every reported finding is the intersection of
              multiple independent proofs.
            </SectionHeading>

            <LayerDiagram />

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
              Platforms not listed above are not advertised as scanner-detected until source
              coverage exists. OpenObserve, Lightstep, Vector SDKs, and Fluent Bit SDKs are
              intentionally excluded from the supported list for now; Segment.io product analytics
              was removed to avoid known false positives. Run{" "}
              <code className="font-mono text-xs">metricguard scan</code> with{" "}
              <code className="font-mono text-xs">--verbose</code> to inspect detected sinks. To register an
              internal wrapper library as a first-class metric sink, see{" "}
              <a href="#precision" className="text-primary underline-offset-2 hover:underline">
                Precision controls
              </a>
              .
            </p>
          </section>

          <section>
            <SectionHeading id="live-api" kicker="Enterprise" title="Live API integration (Enterprise)">
              Live Cardinality Feedback Loop, or LCFL, lets an Enterprise scan compare static
              findings with recent cardinality from a telemetry backend. Every provider is off
              until your organization explicitly enables it.
            </SectionHeading>

            <div className="mb-6 grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Dashboard-managed setup</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-muted-foreground">
                  <p>
                    In Dashboard Settings, choose a provider, enter the minimum credentials and
                    scope that provider needs, then select <strong className="text-foreground">Save and enable</strong>.
                    The scanner fetches enabled configuration only for an authenticated Enterprise
                    scan.
                  </p>
                  <p>
                    For OpenTelemetry findings, configure the OpenTelemetry router and select
                    Prometheus, Mimir, Tempo, or SigNoz. OpenTelemetry is a routing choice, not a
                    separate query service.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Local setup</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-muted-foreground">
                  <p>
                    Set the provider&apos;s complete local environment tuple, including its
                    <code className="mx-1 font-mono text-xs">MG_&lt;VENDOR&gt;_ENABLED=1</code>
                    control, in the scanner process. If any local variable for a provider is
                    present, MetricGuard treats that local tuple as authoritative and does not mix
                    it with dashboard values.
                  </p>
                  <p>
                    A selector such as <code className="font-mono text-xs">MG_OTEL_BACKEND</code>
                    does not enable a provider on its own.
                  </p>
                </CardContent>
              </Card>
            </div>

            <VendorTabs
              sectionId="live-api"
              tabs={LIVE_API_VENDORS.map<VendorTabSpec>((v) => ({
                id: v.id,
                label: v.label,
                panel: (
                  <div className="space-y-4">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Required env vars</h4>
                      <ul className="mt-2 flex flex-wrap gap-1.5">
                        {v.envVars.map((e) => (
                          <li key={e.name} className="rounded-md border border-border/60 bg-muted/30 px-2 py-0.5">
                            <code className="font-mono text-xs text-primary">{e.name}</code>
                            {e.note && <span className="ml-1.5 text-[10px] text-muted-foreground">({e.note})</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Outbound URL</h4>
                      <code className="mt-1 block break-all rounded-md bg-[#0a0e14] px-3 py-2 font-mono text-xs text-foreground/90">{v.outboundUrl}</code>
                    </div>
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Request shape</h4>
                      <pre className="mt-1 overflow-x-auto rounded-md bg-[#0a0e14] px-3 py-2 font-mono text-xs text-foreground/90"><code>{v.requestShape}</code></pre>
                    </div>
                    {v.notes && (
                      <div>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Notes</h4>
                        <div className="mt-1 text-xs text-muted-foreground">{v.notes}</div>
                      </div>
                    )}
                  </div>
                ),
              }))}
            />

            <div className="mt-6 space-y-3 rounded-xl border border-border/60 bg-muted/20 p-5 text-sm text-muted-foreground">
              <p>
                Provider requests are read operations. Grant only the metrics or traces access
                needed for the selected backend. MetricGuard cannot reduce permissions already
                attached to credentials you supply.
              </p>
              <p>
                Dashboard-managed credentials are encrypted at rest and masked in dashboard
                responses. Provider query results are cached in memory for the current scan only.
                A report can include the observed provider, observation window, observed
                cardinality, and LCFL status for a finding. It does not include provider
                credentials.
              </p>
              <p>
                Provider failures do not stop the scan. MetricGuard keeps the static
                classification and records an unavailable or not-queried LCFL status. Keep the
                local report when troubleshooting. If the provider prerequisites and credentials
                look correct but the next scan still cannot query data, send the provider name
                and sanitized LCFL status to{" "}
                <a className="text-primary hover:underline" href="mailto:support@metricguard.io">
                  support@metricguard.io
                </a>
                .
              </p>
              <p>
                Set <code className="font-mono text-xs">MG_LCFL_FETCH_CONFIG=0</code> to skip the
                dashboard configuration fetch for a scan. <code className="font-mono text-xs">MG_LICENSE_OFFLINE=1</code>
                also skips Enterprise license refresh, revoked-token refresh, and the dashboard
                LCFL fetch. Neither setting blocks an explicit upload, a locally enabled provider,
                build tools, or every other process connection. A no-egress deployment also needs
                a cached valid license, no upload option, no enabled external provider, and network
                controls enforced by the deployment environment.
              </p>
            </div>
          </section>

          <section>
            <SectionHeading id="roi-methodology" kicker="FinOps" title="ROI methodology">
              MetricGuard estimates impact as a documented model until live telemetry is connected.
              Each finding carries its assumed cardinality, archetype, platform, unit price, and pricing model
              so the dashboard can show the formula instead of an unexplained dollar figure.
              A dollar estimate is reported where source-to-sink evidence supports cost attribution;
              where it does not, the estimate is withheld rather than reported as zero.
            </SectionHeading>

            <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Archetype defaults</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Mid-market modeling defaults. Enterprise live providers replace these with observed cardinality when available.
                  </p>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground">
                        <tr className="border-b">
                          <th className="py-2 pr-3 font-medium">Archetype</th>
                          <th className="py-2 pr-3 font-medium">Default</th>
                          <th className="py-2 font-medium">Rationale</th>
                        </tr>
                      </thead>
                      <tbody>
                        {IMPACT_ARCHETYPE_DEFAULTS.map((row) => (
                          <tr key={row.archetype} className="border-b last:border-0">
                            <td className="py-2 pr-3 font-medium text-foreground">{row.label}</td>
                            <td className="py-2 pr-3 font-mono tabular-nums">{row.assumedCardinality.toLocaleString()}</td>
                            <td className="py-2 text-muted-foreground">{row.rationale}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>

              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Formula</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm text-muted-foreground">
                    <p>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                        cardinality x unit price = estimated monthly impact
                      </code>
                    </p>
                    <p>
                      Static estimates use the archetype default. When LCFL or a live provider returns observed cardinality,
                      the finding switches to the observed count and states the provider/window used. The formula applies
                      to findings whose source-to-sink evidence supports cost attribution; for the remainder the estimate
                      is withheld and the report shows a dash rather than a dollar amount.
                    </p>
                    <p>
                      Dashboard scale profiles sit between those two states: per-archetype overrides win first, friendly
                      quantities such as registered users or tenants derive the matching archetypes next, and only then
                      does the dashboard fall back to the scanner&apos;s embedded default.
                    </p>
                    <p>
                      These are conservative estimates for triage and budgeting; actual bills depend on retention, queryability,
                      ingestion policies, contracts, and backend-specific billing models.
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Customize to your scale</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm text-muted-foreground">
                    <p>
                      Settings → Scale profile accepts five friendly inputs: registered users, tenants, daily requests,
                      fleet size, and distinct routes. These drive the common user_id, email, session_id, tenant_id,
                      request-id, hostname, and url_path archetype groups.
                    </p>
                    <p>
                      Advanced per-archetype overrides cover every archetype in the table, including dynamic_template
                      and unknown_dynamic. A direct archetype override beats a friendly-input derivation.
                    </p>
                    <p>
                      Every dashboard finding is labeled as Default estimate, Customized, or Observed. Observed live
                      telemetry always wins over both profile values and defaults.
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Pricing estimates</CardTitle>
                    <p className="text-xs text-muted-foreground">
                      Prices last checked {IMPACT_METHOD_VERIFIED_DATE}.
                    </p>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2 text-xs">
                      {IMPACT_PRICING_ESTIMATES.map((row) => (
                        <li key={row.platform} className="rounded-md border bg-muted/30 px-3 py-2">
                          <div className="font-medium text-foreground">{row.label}</div>
                          <div className="mt-1 text-muted-foreground">{row.price}</div>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="install" kicker="Setup" title="Install & requirements">
              MetricGuard ships as a Python package. The license enables the engines; the local
              machine still needs the helper runtimes that each deep engine uses.
            </SectionHeading>

            <div className="space-y-4">
              <div>
                <h3 className="mb-2 text-base font-semibold">Standard install</h3>
<CodeBlock>{`# Requires Python 3.11+
pip install metricguard==1.9.1

# Cache your signed Credits or Enterprise license JWT
metricguard activate $MG_LICENSE_KEY

# Optional full Python dependency set: Semgrep, tree-sitter DFA grammars, Rich UI
pip install "metricguard[pro]"

metricguard --version
metricguard health`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Engine requirements</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>
                    <span className="text-foreground">Base scanner</span> — Python 3.11+
                    and repository read access. Python 3.12 is recommended for CI images.
                  </li>
                  <li>
                    <span className="text-foreground">Semgrep + DFA grammars</span> — install{" "}
                    <code className="font-mono text-xs">metricguard[pro]</code> or the specific
                    optional extras for the 22-language rule layer and tree-sitter DFA engines.
                  </li>
                  <li>
                    <span className="text-foreground">Go SSA</span> —{" "}
                    <code className="font-mono text-xs">mg-go-ssa</code> from the Docker/release
                    bundle or <code className="font-mono text-xs">MG_GO_SSA_BINARY</code>; target
                    Go repos also need a working <code className="font-mono text-xs">go</code>
                    toolchain for module loading.
                  </li>
                  <li>
                    <span className="text-foreground">TypeScript SSA</span> — needs Node.js 18+
                    and <code className="font-mono text-xs">npm ci --omit=dev</code> in{" "}
                    <code className="font-mono text-xs">metricguard/scanners/deep_scan/typescript</code>.
                  </li>
                  <li>
                    <span className="text-foreground">C# SSA</span> — needs{" "}
                    <code className="font-mono text-xs">mg-cs-ssa</code> from the Docker/release
                    bundle or <code className="font-mono text-xs">MG_CS_SSA_BINARY</code>; source
                    builds require the .NET 10 SDK.
                  </li>
                  <li>
                    <span className="text-foreground">Java SSA</span> — needs Java 21+ to execute{" "}
                    <code className="font-mono text-xs">mg-java-ssa.jar</code>; source builds
                    require Maven and JDK 21+.
                  </li>
                  <li>
                    <span className="text-foreground">LCFL live cardinality</span> — Enterprise
                    license, explicit <code className="font-mono text-xs">MG_&lt;VENDOR&gt;_ENABLED=1</code>
                    credentials, and outbound HTTPS to the telemetry provider.
                  </li>
                </ul>
                <p className="mt-3 text-xs text-muted-foreground">
                  Missing optional helpers log a warning and degrade that engine. Run{" "}
                  <code className="font-mono text-xs">metricguard health</code> before enforcing
                  CI when you expect the full engine stack.
                </p>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="cli-reference" kicker="Reference" title="CLI reference">
              The CLI is structured as a single root command with six subcommands.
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
                    The main scan command. Outputs JSON, SARIF, or JUnit XML; generates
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
                    Explains a single rule with severity, archetype, and an advisory guidance
                    example.
                  </p>
                  <CopyCodeBlock
                    code={`metricguard rules explain MG-PY-001`}
                    ruleId="MG-PY-001"
                  />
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

              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">metricguard upload</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Uploads a pre-built SARIF or native mg-json report, or the most recent cached
                    scan via <code className="font-mono text-xs">--last</code>.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">metricguard activate</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Exchanges a Credits or Enterprise license key for a signed local JWT at{" "}
                    <code className="font-mono text-xs">~/.metricguard/license.jwt</code>.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="font-mono text-sm">metricguard license</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Installs signed offline Enterprise license bundles for air-gapped deployments.
                  </p>
                </CardContent>
              </Card>
            </div>

            <aside className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-5">
              <h3 className="font-semibold text-foreground">Send a scan to your dashboard</h3>
              <div className="mt-2 space-y-3 text-sm leading-6 text-muted-foreground">
                <p>
                  Upload is optional and off by default. Run the scan locally or in CI, then choose
                  the delivery behavior your workflow needs.
                </p>
                <CodeBlock>{`# Scan locally and attempt dashboard delivery
metricguard scan . --upload --license-key "$MG_LICENSE_KEY"

# Require dashboard delivery. Upload failure exits with code 3
metricguard scan . --upload --upload-required --license-key "$MG_LICENSE_KEY"

# Upload a report you have already reviewed
metricguard upload report.sarif --license-key "$MG_LICENSE_KEY"

# Upload the most recent eligible locally cached scan
metricguard upload --last --license-key "$MG_LICENSE_KEY"`}</CodeBlock>
                <p>
                  <code className="font-mono text-xs">scan --upload</code> creates the dashboard
                  SARIF payload independently of the local <code className="font-mono text-xs">--format</code>
                  setting. A failed best-effort upload keeps the scan&apos;s normal finding exit.
                  Pairing <code className="font-mono text-xs">--upload-required</code> with
                  <code className="ml-1 font-mono text-xs">--upload</code> makes delivery failure
                  exit with code 3. Using <code className="font-mono text-xs">--upload-required</code>
                  without <code className="font-mono text-xs">--upload</code> is a usage error.
                </p>
                <p>
                  The standalone command uploads the report file you provide. It accepts SARIF
                  2.1.0 or a native MetricGuard JSON report that contains findings. It rejects the
                  public summary format because that file does not contain the full dashboard
                  finding data. The command exits 0 after a
                  successful upload, 2 for invalid use or an unsupported report, and 1 for an HTTP
                  or network failure.
                </p>
                <p>
                  A completed Credits scan uses one credit when MetricGuard finishes the local
                  report. Adding upload to that scan does not add another charge. If dashboard
                  delivery fails, the scan credit remains used because the local scan completed.
                  Best-effort and required delivery change the command&apos;s exit behavior, not the
                  credit completion. Enterprise scans and uploads are not metered by scan credits.
                </p>
                <p>
                  A valid scan receipt links an inline or later standalone upload to the scan that
                  already used its credit. A standalone upload without a scan receipt is metered
                  separately. If you supply a receipt that cannot be redeemed, MetricGuard rejects
                  the upload instead of falling back to a new charge.
                </p>
                <h4 className="font-semibold text-foreground">Before you upload</h4>
                <p>
                  The report can contain file paths, relevant code snippets, finding messages,
                  evidence, remediation details, fingerprints, cost context, and scan information.
                  It does not send your repository as a source tree. The repository URL, commit,
                  and branch are included by default so your team can identify the scanned
                  revision. <code className="font-mono text-xs">--no-git-metadata</code> removes
                  those Git envelope values, but it does not remove finding paths, snippets,
                  evidence, or remediation context.
                </p>
                <p>
                  Uploads require HTTPS except for loopback development addresses. If delivery
                  from <code className="mx-1 font-mono text-xs">scan --upload</code> fails, retry
                  the exact cached dashboard payload with
                  <code className="mx-1 font-mono text-xs">metricguard upload --last</code>. Use
                  <code className="mx-1 font-mono text-xs">metricguard upload FILE</code> for a
                  separately prepared SARIF or native MetricGuard JSON report. If the problem
                  continues, email{" "}
                  <a className="text-primary hover:underline" href="mailto:support@metricguard.io">
                    support@metricguard.io
                  </a>{" "}
                  with the command, exit code, and sanitized error. Do not email a license key,
                  provider credential, report, or confidential source code unless support gives
                  you an approved secure channel.
                </p>
                <p>
                  Hosted reports are normally retained for 90 days. An authorized organization
                  administrator can request access, export, correction, organization deletion, or
                  earlier report deletion through{" "}
                  <a className="text-primary hover:underline" href="mailto:support@metricguard.io">
                    support@metricguard.io
                  </a>
                  . Review the <Link className="text-primary hover:underline" href="/privacy">Privacy Policy</Link>
                  {" "}for verification, retention exceptions, and backup handling.
                </p>
              </div>
            </aside>
          </section>

          <section>
            <SectionHeading id="rules" kicker="Coverage" title="Rules by language">
              Every MetricGuard rule targets a specific metric sink in a specific language ecosystem.
              Browse by language to see rule counts, severity distribution, and link to the full index.
            </SectionHeading>
            <RulesTeaserGrid />
          </section>

          <section>
            <SectionHeading id="scan-flags" kicker="metricguard scan" title="scan flag reference">
              Every flag is grouped by purpose. Help text is mirrored from the live argparse
              definitions in the CLI binary.
            </SectionHeading>

            <div className="space-y-10">
              {SCAN_FLAG_GROUPS.map((group) => (
                <div key={group.id} id={`flags-${group.id}`} className="scroll-mt-24">
                  <StickyGroupHeader title={group.title} description={group.description} />
                  <div className="rounded-xl border border-border/50 bg-card/30 px-5 py-2">
                    {group.flags.map((flag) => (
                      <FlagRow
                        key={flag.flag}
                        flag={flag.flag}
                        defaultValue={flag.default}
                        enterpriseOnly={flag.enterpriseOnly}
                        status={flag.status}
                        exampleHref={flag.exampleHref}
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

            <VendorTabs
              sectionId="output-formats"
              tabs={OUTPUT_FORMATS.map((o) => ({
                id: o.id,
                label: o.label,
                panel: (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">{o.description}</p>
                    <CopyCodeBlock code={o.command} filename={o.filename} />
                    {o.highlights && (
                      <ul className="flex flex-wrap gap-1.5 pt-1">
                        {o.highlights.map((h) => (
                          <li key={h.key}>
                            <a
                              href={h.anchor}
                              className="rounded-md border border-border/60 bg-muted/30 px-2 py-0.5 font-mono text-[11px] text-primary hover:underline"
                            >
                              {h.key} →
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ),
              }))}
            />
          </section>

          <section>
            <SectionHeading id="ci-cd" kicker="Pipelines" title="CI/CD integration">
              Add MetricGuard to pull requests with an explicit report, publication, and final
              gate contract.
            </SectionHeading>

            <div className="mb-5 space-y-3 text-sm leading-6 text-muted-foreground">
              <p>
                Credits and Enterprise can run the Action. A completed Credits scan uses one
                credit, while Enterprise scans are unlimited. Changed-file scans, JSON, SARIF,
                JUnit, policies, severity gates, executive reports, compliance evidence files,
                and optional dashboard upload are available with both plans. Enterprise also
                provides staged-file scans and generated pull-request comment files.
              </p>
              <p>
                The GitHub workflows use full checkout history for the pull-request base SHA,
                upload SARIF when the file exists, and apply the scanner result only after output
                handling. The Enterprise workflow also posts the Markdown review generated by
                MetricGuard. The Action creates files; your workflow owns checkout, GitHub
                permissions, publication, and comment posting.
              </p>
              <p>
                The secret-bearing job skips pull requests from forks. Do not change it to
                <code className="mx-1 font-mono text-xs">pull_request_target</code> and then check
                out untrusted pull-request code. Review fork contributions before starting a
                trusted scan, or use a separate workflow that does not receive secrets.
              </p>
              <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-amber-100">
                Release references are pending publication. These provisional recipes contain
                placeholders for the Action, package, or image. Do not run them until the
                published release tag, immutable commit, package version, and image reference
                replace every placeholder.
              </p>
              <p>
                Match the local report name to its format: <code className="font-mono text-xs">.sarif</code>
                {" "}for SARIF, <code className="font-mono text-xs">.json</code> for JSON, or
                {" "}<code className="font-mono text-xs">.xml</code> for JUnit. Dashboard upload
                sends an internal SARIF payload even when the local report uses JSON or JUnit.
              </p>
            </div>

            <VendorTabs
              sectionId="ci-cd"
              tabs={CI_RECIPES.map((c) => ({
                id: c.id,
                label: c.label,
                panel: (
                  <div className="space-y-2">
                    {c.provisional && (
                      <p className="text-xs text-amber-200">
                        Release reference pending. Review the workflow now, but wait for the
                        published artifact reference before use.
                      </p>
                    )}
                    <CopyCodeBlock code={c.snippet} filename={c.filename} />
                  </div>
                ),
              }))}
            />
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
                {/* Internal rule-reference task: extend ruleId chip to docs page so rule-specific
                    snippets show the red-dot identity treatment matching the landing X-Ray. */}
                <CopyCodeBlock
                  code={`counter.labels(user_id=request.user.id).inc()  # metricguard:ignore`}
                  ruleId="MG-PY-001"
                />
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
version: 1
max_cost_per_pr_usd: 500
fail_on: high
max_findings_per_pr: 10
scopes:
  - path: services/billing/**
    fail_on: critical
    max_cost_usd: 250
  - team: "@platform-observability"
    fail_on: high
    max_cost_usd: 200`}</CodeBlock>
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

            <ConfigYamlExplainer />
            <p className="mt-2 mb-4 text-xs text-muted-foreground/70">Or copy the full file:</p>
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
              Override defaults without changing the command line. Credential-bearing values
              marked below are redacted from logs and error reports. For the exact Enterprise
              offline boundary, see <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">MG_LICENSE_OFFLINE</code>.
            </SectionHeading>

            <div className="overflow-x-auto rounded-xl border border-border/50">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Variable</th>
                    <th className="px-4 py-3 font-medium">Purpose</th>
                    <th className="px-4 py-3 font-medium">Redaction risk</th>
                  </tr>
                </thead>
                <tbody>
                  {ENV_VARS.map((env) => (
                    <tr key={env.name} className="border-t border-border/40">
                      <td className="px-4 py-3 align-top">
                        <code className="font-mono text-xs text-primary">{env.name}</code>
                      </td>
                      <td className="px-4 py-3 align-top text-muted-foreground">{env.purpose}</td>
                      <td className="px-4 py-3 align-top">
                        {env.redactionRisk ? (
                          <span className="rounded-full border border-amber-500/40 px-1.5 py-0 text-[10px] uppercase tracking-wider text-amber-300">
                            {env.redactionRisk} — auto-redacted
                          </span>
                        ) : (
                          <span className="text-[10px] text-muted-foreground/60">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <SectionHeading id="performance" kicker="Speed" title="CI performance & caching">
              CI scan time is dominated by dependency graph restore plus project-level SSA
              analysis. The numbers below are measured on an Apple M4 / 10-core reference host;
              standard hosted CI is commonly 2-4x slower depending on CPU class, network, and
              cache restore time.
            </SectionHeading>

            <div className="space-y-8">
              <div>
                <h3 className="mb-3 text-base font-semibold">Warm-cache diff expectations</h3>
                <div className="overflow-x-auto rounded-xl border border-border/50">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">SSA bridge</th>
                        <th className="px-4 py-3 font-medium">Measured sample</th>
                        <th className="px-4 py-3 font-medium">First run</th>
                        <th className="px-4 py-3 font-medium">Warm run</th>
                        <th className="px-4 py-3 font-medium">Cache layer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {CI_SSA_EXPECTATIONS.map((row) => (
                        <tr key={row.language} className="border-t border-border/40">
                          <td className="px-4 py-3 font-medium">{row.language}</td>
                          <td className="px-4 py-3 text-muted-foreground">{row.sample}</td>
                          <td className="px-4 py-3 font-mono text-xs">{row.firstRun}</td>
                          <td className="px-4 py-3 font-mono text-xs">{row.warmRun}</td>
                          <td className="px-4 py-3 text-muted-foreground">{row.cache}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  First run means the cache key is new or evicted. Warm run means dependencies and{" "}
                  <code className="font-mono text-xs">~/.metricguard/prescan_cache</code> were
                  already restored for the same branch/repo/cache key.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">How ephemeral runners stay warm</h3>
                <p className="text-sm text-muted-foreground">
                  Multi-GB caches are stored by the CI provider&apos;s cache service, not in git.
                  GitHub Actions restores matching cache keys before the scan step and saves new
                  keys after a successful job. GitHub&apos;s default cache limit is about 10 GB per
                  repository, so keep keys split by ecosystem; granular Go, Maven, NuGet, Node,
                  and MetricGuard keys avoid one large archive evicting everything else. For
                  monorepos where restore time itself becomes expensive, self-hosted or persistent
                  runners are the zero-restore-cost option.
                </p>
              </div>

              <div>
                <h3 className="mb-3 text-base font-semibold">Measured cache sizes</h3>
                <div className="overflow-x-auto rounded-xl border border-border/50">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">Layer</th>
                        <th className="px-4 py-3 font-medium">Sample repo</th>
                        <th className="px-4 py-3 font-medium">Directory</th>
                        <th className="px-4 py-3 font-medium">Measured size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {CI_CACHE_SIZE_MEASUREMENTS.map((row) => (
                        <tr key={`${row.language}-${row.directory}`} className="border-t border-border/40">
                          <td className="px-4 py-3 font-medium">{row.language}</td>
                          <td className="px-4 py-3 text-muted-foreground">{row.repo}</td>
                          <td className="px-4 py-3">
                            <code className="font-mono text-xs">{row.directory}</code>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs">{row.size}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="mb-3 text-base font-semibold">GitHub Actions cache steps</h3>
                <p className="mb-3 text-sm text-muted-foreground">
                  Put these workflow steps before the MetricGuard scan. The official MetricGuard
                  action is a Docker action, so <code className="font-mono text-xs">actions/cache</code>{" "}
                  must run in the caller workflow rather than inside the action metadata.
                </p>
                <CodeBlock>{GITHUB_ACTIONS_CACHE_SNIPPET}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">GitLab and Jenkins runners</h3>
                <p className="text-sm text-muted-foreground">
                  Persist the same directories in your runner cache:{" "}
                  <code className="font-mono text-xs">~/go/pkg/mod</code>,{" "}
                  <code className="font-mono text-xs">~/.cache/go-build</code>,{" "}
                  <code className="font-mono text-xs">~/.m2/repository</code>,{" "}
                  <code className="font-mono text-xs">~/.nuget/packages</code>,{" "}
                  <code className="font-mono text-xs">~/.npm</code>, project{" "}
                  <code className="font-mono text-xs">node_modules</code>, and{" "}
                  <code className="font-mono text-xs">~/.metricguard/prescan_cache</code>.
                  Use separate keys per ecosystem and include the package-manager lockfile hash
                  plus the MetricGuard version in the prescan key.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Diff scans vs full scans</h3>
                <p className="text-sm text-muted-foreground">
                  Use <code className="font-mono text-xs">--diff origin/main</code> for pull
                  requests and <code className="font-mono text-xs">--staged</code> for pre-commit
                  hooks. Diff mode narrows the files entering the scan, but Go, TypeScript, Java,
                  and C# SSA still load the module or project root for changed files so type
                  resolution stays correct. Use full scans for first adoption, nightly baselines,
                  and dependency-wide rewrites.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Emergency speed escape hatch</h3>
                <p className="text-sm text-muted-foreground">
                  <code className="font-mono text-xs">MG_NO_DEEP_SCAN=1</code> skips the heavy
                  DFA/SSA deep-analysis layer and runs Semgrep-only detection. It is useful when
                  CI must stay green during a temporary toolchain outage, but recall drops because
                  cross-module wrapper flows and boundedness proofs are not evaluated.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Worker and timeout controls</h3>
                <p className="text-sm text-muted-foreground">
                  The per-file worker pool auto-tunes from CPU and memory; dedicated CI runners
                  can override with <code className="font-mono text-xs">--workers N</code>. Heavy
                  SSA prescans also use a RAM-tiered worker pool and respect{" "}
                  <code className="font-mono text-xs">--ssa-timeout</code> for project-level
                  analyzers.
                </p>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Benchmark: scan time vs repo size</h3>
                <BenchmarkChart />
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="troubleshooting" kicker="Help" title="Troubleshooting">
              Common pitfalls and how to recover.
            </SectionHeading>

            <TroubleshootAccordion items={TROUBLESHOOT_ITEMS} />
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
      </>
    </DocsShell>
  );
}
