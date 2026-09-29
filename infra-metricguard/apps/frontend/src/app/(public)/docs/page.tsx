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
import { OUTPUT_ARTIFACTS, OUTPUT_FORMATS } from "./_data/output-formats";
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

// Page order. The grouped nav lives in DOCS_SECTION_MANIFEST and is ordered by
// group instead, so the two orders differ by design; the id SETS must match and
// `_data/__tests__/section-manifest.test.ts` enforces that.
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
  { id: "json-fields", label: "JSON report fields" },
  { id: "exit-codes", label: "Exit codes" },
  { id: "ci-cd", label: "CI/CD integration" },
  { id: "integrations", label: "Alerts & issue tracking" },
  { id: "upload-api", label: "Report upload API" },
  { id: "suppression", label: "Suppression & baselines" },
  { id: "codeowners", label: "Team attribution via CODEOWNERS" },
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

/**
 * Render gate for every measured performance figure on this page.
 *
 * P9-DOC-014 freezes all scan-time, throughput, warm-versus-cold,
 * cache-speedup, worker-sizing, and monorepo-duration claims on every
 * customer surface until they are re-measured and approved on the shipping
 * release. The tables, the hosted-CI slowdown multiplier,
 * and the benchmark chart below therefore do not render. The data and the
 * layout are kept so re-enabling is a single flip once the freeze lifts.
 *
 * REBIND-AT-LAUNCH: set this to true in the same change that re-measures
 * CI_SSA_EXPECTATIONS, CI_CACHE_SIZE_MEASUREMENTS, the hosted-CI multiplier,
 * and `_data/benchmarks.ts` (whose cliVersion/benchmarkedOn provenance must
 * match the shipping release before the chart may be shown).
 */
const SHOW_PERFORMANCE_BENCHMARKS = false;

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

/**
 * Pinned CLI version rendered by the install cards, the install snippet, the
 * version selector, and the cache-key snippet.
 *
 * This is a hand-maintained constant, not a value read from package.json (the
 * frontend package version is unrelated to the scanner release). It is a
 * release-checklist item: bump it here in the same change that publishes a new
 * scanner version, and every install command on the page follows.
 */
const METRICGUARD_CLI_VERSION = "1.9.1";

/**
 * Date this page's content was last reviewed against the engine, as an ISO day.
 *
 * It is a maintained constant, not a build timestamp: a build clock made every
 * deploy claim "updated today" whether or not a word had changed. Update it
 * when the content changes, and leave it alone for an unrelated redeploy.
 */
const DOCS_LAST_UPDATED = "2026-07-30";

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
      lastUpdated={DOCS_LAST_UPDATED}
    >
      <>
          <section>
            <SectionHeading id="quickstart" kicker="Getting started" title="Quickstart">
              Install, activate, scan, and gate a repository with the same CLI used in CI.
            </SectionHeading>

            <aside className="mb-6 rounded-xl border border-border/60 bg-muted/20 p-5">
              <h3 className="font-semibold text-foreground">Before the first command: dashboard setup</h3>
              <div className="mt-2 space-y-2 text-sm leading-6 text-muted-foreground">
                <p>
                  Creating an organization provisions a Credits license immediately, with a
                  starting balance of <strong className="text-foreground">zero credits</strong>.
                  Buy credits or redeem a coupon in Dashboard Credits before the first scan,
                  because a Credits scan reserves a credit before analysis begins.
                </p>
                <p>
                  The organization license key lives in{" "}
                  <Link className="text-primary hover:underline" href="/settings">
                    Dashboard Settings
                  </Link>
                  . Only organization administrators can read it: members with the viewer role
                  see the tier and customer identifier but never the key itself. Copy it into{" "}
                  <code className="font-mono text-xs">MG_LICENSE_KEY</code> for local use and
                  into a masked CI secret for pipelines.
                </p>
                <p>
                  Administrators can rotate the key from Settings at any time. Rotation takes
                  effect immediately, so update every pipeline in the same change.
                </p>
              </div>
            </aside>

            <div className="grid gap-4 md:grid-cols-4">
              {[
                {
                  icon: Terminal,
                  title: "Install",
                  cmd: `pip install "metricguard[pro]==${METRICGUARD_CLI_VERSION}"`,
                  body:
                    "The [pro] extra adds the pattern-matching layer and the tree-sitter data-flow grammars; a bare install omits both. Verify the result with metricguard health. Linux and macOS are supported targets, and Windows is best-effort.",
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
                    "Exits 1 on any actionable finding at high severity or above. Suppressed noise never fails a build. Drop-in for GitHub Actions, GitLab, Jenkins, Azure DevOps, or any pipeline.",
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
              The scanner is a six-layer pipeline. Each layer narrows the funnel and contributes
              a different class of evidence, so every reported finding is the intersection of
              multiple independent proofs.
            </SectionHeading>

            <LayerDiagram />

            <p className="mt-6 text-sm text-muted-foreground">
              Layer 1 and the cloud SDK scanners in Layer 4 find candidates, Layers 2–4 prove
              them, Layer 5 ranks and reports, and Layer 6 confirms against live telemetry for
              Enterprise scans that enable it. SSA-validated findings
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
<CodeBlock>{`# Requires Python 3.11+. The [pro] extra installs the full Python
# dependency set: Semgrep, the tree-sitter DFA grammars, and the Rich UI.
pip install "metricguard[pro]==${METRICGUARD_CLI_VERSION}"

# Cache your signed Credits or Enterprise license JWT
metricguard activate $MG_LICENSE_KEY

metricguard --version
metricguard health`}</CodeBlock>
                <p className="mt-2 text-xs text-muted-foreground">
                  A bare <code className="font-mono text-[11px]">pip install metricguard</code>{" "}
                  omits Semgrep and the tree-sitter grammars, so the pattern layer and several
                  data-flow engines contribute nothing and the scan looks quiet rather than
                  clean. Install the extra, or install{" "}
                  <code className="font-mono text-[11px]">metricguard[semgrep,deep_scan]</code>{" "}
                  when the Rich terminal UI is unwanted.
                </p>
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
                    <span className="text-foreground">Java SSA</span> — needs a Java 21 or newer
                    runtime to execute{" "}
                    <code className="font-mono text-xs">mg-java-ssa.jar</code>, which is compiled
                    for Java 21; a Java 17 runtime rejects it with an unsupported class-file
                    version. Source builds require Maven and JDK 21+.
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

              <div id="java-dependencies" className="scroll-mt-24">
                <h3 className="mb-2 text-base font-semibold">Java dependency resolution</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Java deep analysis needs the third-party bytecode a project compiles against.
                  Without it, the analyzer still parses your sources but cannot prove flows that
                  pass through library types, which is the usual reason deep Java findings look
                  missing. MetricGuard never invokes your build tool unless you ask it to, so
                  choose one of the three options below.
                </p>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>
                    <span className="text-foreground">Supply the classpath</span> — run{" "}
                    <code className="font-mono text-xs">mvn dependency:copy-dependencies</code>{" "}
                    (or the Gradle equivalent) in CI, then point{" "}
                    <code className="font-mono text-xs">MG_JAVA_CLASSPATH</code> at the resulting
                    jars. This is the recommended CI setup because the build step stays under
                    your control.
                  </li>
                  <li>
                    <span className="text-foreground">Let MetricGuard resolve it</span> — set{" "}
                    <code className="font-mono text-xs">MG_JAVA_AUTO_RESOLVE_DEPS=1</code> and the
                    analyzer invokes Maven for the project itself. Resolution is bounded by{" "}
                    <code className="font-mono text-xs">MG_JAVA_MAVEN_TIMEOUT</code> (default 600
                    seconds), after which the scan continues with whatever classpath it has.
                  </li>
                  <li>
                    <span className="text-foreground">Reuse a resolved classpath</span> — the
                    resolved classpath is cached for seven days under{" "}
                    <code className="font-mono text-xs">~/.metricguard/java_classpath_cache</code>.
                    Move it with{" "}
                    <code className="font-mono text-xs">MG_JAVA_CLASSPATH_CACHE_DIR</code> to
                    persist it between CI jobs, or set{" "}
                    <code className="font-mono text-xs">MG_JAVA_CLASSPATH_CACHE=0</code> to
                    disable it.
                  </li>
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  Parser threads within a single Java project default to four and are tunable
                  with <code className="font-mono text-xs">MG_JAVA_PARSE_PARALLEL</code>.
                </p>
              </div>

              <div id="scanned-and-skipped" className="scroll-mt-24">
                <h3 className="mb-2 text-base font-semibold">What is scanned, and what is skipped</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>
                    <span className="text-foreground">File size</span> — files larger than 1 MiB
                    are skipped as an out-of-memory guard. JSON-flavor files get a 10 MiB
                    allowance, because real Grafana dashboards and CloudWatch exports routinely
                    exceed 1 MiB.
                  </li>
                  <li>
                    <span className="text-foreground">Minified and generated files</span> — the
                    pattern layer skips files that read as minified or machine-generated, judged
                    from line density and generated-file headers rather than from the filename.
                    Set <code className="font-mono text-xs">MG_NO_L1_CONTENT_SKIP=1</code> to
                    scan them anyway.
                  </li>
                  <li>
                    <span className="text-foreground">Deep analysis is independent</span> — that
                    skip applies to the pattern layer only. The data-flow and SSA engines make
                    their own file selection, subject to the same size caps, so a generated file
                    can still produce a proven finding.
                  </li>
                  <li>
                    <span className="text-foreground">Directories</span> — test, fixture, mock,
                    build-output, and dependency directories are ignored by default. Extend the
                    list with <code className="font-mono text-xs">extend_ignored_dirs</code>, or
                    exclude paths with <code className="font-mono text-xs">ignored_paths</code>{" "}
                    and <code className="font-mono text-xs">.metricguardignore</code>. Vendored
                    third-party source is deliberately <em>not</em> ignored by default, because
                    vendored code compiles into the shipped binary and emits real metrics.
                  </li>
                </ul>
              </div>

              <div id="docker" className="scroll-mt-24">
                <h3 className="mb-2 text-base font-semibold">Container image</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  The repository ships a Dockerfile that produces a runtime image with the Python
                  package, the Go and C# analyzer binaries, the Java analyzer jar with a bundled
                  Java 21 runtime, and the TypeScript analyzer dependencies already in place. It
                  is the same image the GitHub Action uses, and its entrypoint is the CLI itself.
                  No public registry image is published yet, so build it from source:
                </p>
<CodeBlock>{`docker build -t metricguard:local .

docker run --rm \\
  -v "$(pwd)":/github/workspace \\
  -e MG_LICENSE_KEY="$MG_LICENSE_KEY" \\
  metricguard:local scan . --format sarif --output /github/workspace/mg.sarif`}</CodeBlock>
                <p className="mt-2 text-xs text-muted-foreground">
                  The image working directory is{" "}
                  <code className="font-mono text-[11px]">/github/workspace</code>, so mount the
                  repository there and write reports to the same path to get them back on the
                  host. Pass the license key as an environment variable at run time; never bake
                  it into an image layer. A container is also the simplest way to run every deep
                  engine on a host that lacks the Go, Node, Java, and .NET toolchains.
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
              Pick the renderer that matches your downstream tool, then add any of the side
              artifacts a scan can produce alongside it.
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

            <h3 className="mb-3 mt-8 text-base font-semibold">Side artifacts</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              These are additional files, not{" "}
              <code className="font-mono text-xs">--format</code> values, so any of them can
              accompany a JSON, SARIF, or JUnit report in the same run.
            </p>
            <div className="space-y-4">
              {OUTPUT_ARTIFACTS.map((artifact) => (
                <div
                  key={artifact.id}
                  className="rounded-xl border border-border/50 bg-card/30 p-5"
                >
                  <h4 className="text-sm font-semibold text-foreground">{artifact.label}</h4>
                  <p className="mt-1 text-sm text-muted-foreground">{artifact.description}</p>
                  <div className="mt-3">
                    <CopyCodeBlock code={artifact.command} filename={artifact.filename} />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <SectionHeading id="json-fields" kicker="Reference" title="JSON report fields">
              The JSON report is the customer-facing projection of a scan, not a dump of engine
              internals. It groups scanner observations into one issue per root cause, states a
              status for every leg of the evidence chain, and carries its own field dictionary so
              a parser never has to guess what a key means.
            </SectionHeading>

            <div className="space-y-6">
              <div className="grid gap-4 md:grid-cols-3">
                <Card className="glass">
                  <CardHeader>
                    <CardTitle className="text-sm">report.json</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">
                      The default document. Curated, stable, and safe to share: statuses and
                      evidence rather than engine internals. Suppressed findings are counted and
                      summarized, never listed as issues.
                    </p>
                  </CardContent>
                </Card>
                <Card className="glass">
                  <CardHeader>
                    <CardTitle className="text-sm">report.dev.json</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">
                      A row-complete sidecar written next to a file-backed JSON report for
                      support and debugging (the primary file&apos;s name without{" "}
                      <code className="font-mono text-[11px]">.json</code>, plus{" "}
                      <code className="font-mono text-[11px]">.dev.json</code>). One entry per
                      raw observation, before issue grouping. Identify it by its{" "}
                      <code className="font-mono text-[11px]">report_kind</code>, not its file
                      name; its{" "}
                      <code className="font-mono text-[11px]">field_descriptions</code> block
                      describes every key. Suppress it with{" "}
                      <code className="font-mono text-[11px]">--no-dev-json</code>.
                    </p>
                  </CardContent>
                </Card>
                <Card className="glass">
                  <CardHeader>
                    <CardTitle className="text-sm">--raw envelope</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs text-muted-foreground">
                      The full diagnostic envelope, including per-engine errors and analyzer
                      proof marks. Intended for audit and support workflows; its internal fields
                      are not a stable interface.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <div>
                <h3 className="mb-3 text-base font-semibold">Top-level keys</h3>
                <div className="overflow-x-auto rounded-xl border border-border/50">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">Key</th>
                        <th className="px-4 py-3 font-medium">Contents</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ["schema_version", "Report schema identifier. Pin your parser to it."],
                        ["report_kind / report_description", "What kind of report this is, in machine and human form."],
                        ["scan", "Scan identity: MetricGuard version, edition, scan id, and scan date."],
                        ["summary", "Counts by classification, issue and observation totals, folding statistics, suppression counts, and scan-health status."],
                        ["field_descriptions", "One-line meaning for every status and evidence field used in the report."],
                        ["status_descriptions", "Allowed values, with descriptions, for each status enumeration."],
                        ["active_issues", "One entry per actionable issue: a root cause with its representative location and folded sibling sites."],
                        ["root_cause_groups", "Display-only grouping of compatible issues, for reports with many related sinks."],
                        ["suppressed_groups", "Grouped summary of suppressed observations, with per-rule counts."],
                        ["scan_health", "Coverage status, plus which engines, languages, or files degraded during the scan."],
                      ].map(([key, meaning]) => (
                        <tr key={key} className="border-t border-border/40">
                          <td className="px-4 py-3 align-top">
                            <code className="font-mono text-xs text-primary">{key}</code>
                          </td>
                          <td className="px-4 py-3 align-top text-muted-foreground">{meaning}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="mb-3 text-base font-semibold">Fields on an issue</h3>
                <div className="overflow-x-auto rounded-xl border border-border/50">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">Group</th>
                        <th className="px-4 py-3 font-medium">Fields</th>
                        <th className="px-4 py-3 font-medium">Use</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        [
                          "Identity",
                          "rule_id, severity, classification, fingerprint, canonical_fingerprint",
                          "Route and deduplicate. Both fingerprints are line-agnostic and survive refactors: fingerprint is the semantic join key, shared by the sinks of one rule, metric, and label identity (per file when that identity is incomplete), and canonical_fingerprint groups findings for display. Baselines match neither. They match each occurrence by its SARIF partialFingerprints.primaryLocationLineHash, so baselining one sink never hides another sink with the same fingerprint.",
                        ],
                        [
                          "Location",
                          "file, line, display_location, display_location_role, observation_location, source_location, sink_location, observation_line_is_sink, canonical_source_path",
                          "Where to look. A finding has both a source location, where the unbounded value originates, and a sink location, where it reaches telemetry.",
                        ],
                        [
                          "Evidence chain",
                          "report_status, source_status, ssa_status, metric_status, label_status, ownership_status, proof_depth, evidence, data_flow, validating_engine_health",
                          "How much of the chain was proved, and by which engine. Each status has a described value set in status_descriptions.",
                        ],
                        [
                          "Telemetry shape",
                          "metric_name, label, peer_labels, per_label_classification, dimension_members, affected_dimension_kind, telemetry_provider, signal_kind, sink, sink_kind, risk_basis, observed_cardinality_status",
                          "What the metric is, which label is unbounded, and which platform receives it. Observed cardinality is populated only when live cardinality is enabled.",
                        ],
                        [
                          "Source shape",
                          "source, source_kind, language, query_metric_expression, query_grouping_keys, dashboard_title, panel_title",
                          "What kind of value is flowing, and for dashboard or query findings, which query and grouping keys produced it.",
                        ],
                        [
                          "Ownership",
                          "owner, ownership_scope, component_type, component_path, component_revision",
                          "Team attribution from CODEOWNERS, plus the component the finding belongs to. See Team attribution via CODEOWNERS.",
                        ],
                        [
                          "Remediation",
                          "why, remediation",
                          "Plain-language reason and the suggested fix, including before-and-after code where a template applies.",
                        ],
                      ].map(([group, fields, use]) => (
                        <tr key={group} className="border-t border-border/40">
                          <td className="px-4 py-3 align-top font-medium">{group}</td>
                          <td className="px-4 py-3 align-top">
                            <code className="font-mono text-[11px] text-primary">{fields}</code>
                          </td>
                          <td className="px-4 py-3 align-top text-muted-foreground">{use}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  Null and empty values are omitted rather than emitted as nulls, so treat every
                  field as optional. A dollar estimate is present only where source-to-sink
                  evidence supports cost attribution — see{" "}
                  <a href="#roi-methodology" className="text-primary underline-offset-2 hover:underline">
                    ROI methodology
                  </a>
                  . Cluster, confidence, and effort signals drive the dashboard and the executive
                  report; the JSON report exposes their outcome as the issue grouping, the
                  evidence chain, and the remediation block rather than as raw scores.
                </p>
              </div>
            </div>
          </section>

          <section>
            <SectionHeading id="exit-codes" kicker="Reference" title="Exit codes">
              One table for every command. A scan is a soft gate by default: findings alone do
              not fail a build until a severity threshold or a policy says so.
            </SectionHeading>

            <div className="overflow-x-auto rounded-xl border border-border/50">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Code</th>
                    <th className="px-4 py-3 font-medium">Meaning</th>
                    <th className="px-4 py-3 font-medium">Typical cause</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    [
                      "0",
                      "Success",
                      "The scan completed with nothing at or above the fail threshold, or the subcommand (health, activate, rules explain, baseline creation, upload) succeeded.",
                    ],
                    [
                      "1",
                      "Gate failed",
                      "An actionable finding met --fail-on, a policy rule was violated, an Enterprise-only flag was used without an Enterprise license, no scan credit could be reserved, or a standalone upload failed at the network or HTTP layer.",
                    ],
                    [
                      "2",
                      "Usage or configuration error",
                      "Missing or invalid arguments, config, or policy file; a non-HTTPS API URL; conflicting flags such as --upload-required without --upload; no license key for activation or upload; or --strict-suppress finding a bare noqa comment. Nothing was scored.",
                    ],
                    [
                      "3",
                      "Delivery or write failure",
                      "The report or executive file could not be written, --upload-required was set and delivery failed, or an unexpected engine exception ended the scan.",
                    ],
                    [
                      "130",
                      "Interrupted",
                      "Ctrl-C during a scan. It is deliberately distinct from 3 so a pipeline that retries on 3 does not retry a human cancellation. Any reserved scan credit is released.",
                    ],
                  ].map(([code, meaning, cause]) => (
                    <tr key={code} className="border-t border-border/40">
                      <td className="px-4 py-3 align-top">
                        <code className="font-mono text-xs text-primary">{code}</code>
                      </td>
                      <td className="px-4 py-3 align-top font-medium">{meaning}</td>
                      <td className="px-4 py-3 align-top text-muted-foreground">{cause}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              In a pipeline, treat 1 as a real gate result to act on, 2 as a configuration bug in
              the pipeline itself, and 3 as retryable infrastructure trouble. Piping scan output
              into a command that closes the stream early, such as{" "}
              <code className="font-mono text-xs">head</code>, terminates the process on the
              broken pipe as any well-behaved CLI does.
            </p>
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
                Pin an exact scanner version in CI rather than tracking the latest release, so an
                engine change never lands mid-sprint as an unexplained new finding or a changed
                gate result. Review the release notes, bump the pin deliberately, and keep the
                same pin in the prescan cache key so cached analyzer output is never reused across
                versions. Every recipe below carries a version placeholder for that reason.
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
            <SectionHeading id="integrations" kicker="Integration" title="Alerts & issue tracking">
              An uploaded scan can notify Slack and open Jira issues automatically. Both
              integrations are available on Credits and Enterprise, both are configured per
              organization in the dashboard, and both stay off until an administrator enables
              them.
            </SectionHeading>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Slack scan alerts</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-muted-foreground">
                  <p>
                    Create an incoming webhook in Slack (Apps, then Incoming Webhooks, then add
                    it to the channel you want) and paste the webhook URL into Dashboard
                    Settings. The webhook itself determines the channel, so MetricGuard never
                    asks for one.
                  </p>
                  <p>
                    Choose a minimum severity: critical only, high and above, medium and above,
                    low and above, or all findings. After each upload MetricGuard counts the
                    findings at or above that severity and posts a scan summary only when the
                    count is greater than zero.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Jira issue creation</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-muted-foreground">
                  <p>
                    Provide four values: the Atlassian base URL, the account email, an API
                    token, and the target project key. All four are required before the
                    integration can be enabled, and the token is stored encrypted and never
                    returned in dashboard responses.
                  </p>
                  <p>
                    Jira uses the same minimum-severity control. When an upload inserts new
                    findings, MetricGuard creates issues for those at or above the threshold and
                    records the issue key on the finding, so a later scan of the same finding
                    does not open a duplicate.
                  </p>
                </CardContent>
              </Card>
            </div>

            <div className="mt-6 space-y-3 rounded-xl border border-border/60 bg-muted/20 p-5 text-sm text-muted-foreground">
              <p>
                <strong className="text-foreground">Who can configure it.</strong> Only
                organization administrators may save or toggle an integration. Members with the
                viewer role see the section but cannot change it.
              </p>
              <p>
                <strong className="text-foreground">Verify before relying on it.</strong> Each
                provider has a test action in Settings that sends a probe using the saved
                configuration, and the dashboard records when that provider last fired, so a
                silent webhook is easy to spot.
              </p>
              <p>
                <strong className="text-foreground">Delivery is best effort.</strong> Alerting
                runs after a report is stored and never blocks or fails an upload. A rejected
                webhook or an unreachable Jira instance leaves the report intact.
              </p>
            </div>
          </section>

          <section>
            <SectionHeading id="upload-api" kicker="Integration" title="Report upload API">
              Teams that generate reports outside the CLI can post them directly. The CLI uses
              the same endpoint, so the contract below also describes what{" "}
              <code className="font-mono text-xs">--upload</code> does.
            </SectionHeading>

<CodeBlock>{`curl -sS -X POST "https://api.metricguard.io/api/v1/sarif/upload" \\
  -H "X-License-Key: $MG_LICENSE_KEY" \\
  -H "Content-Type: application/json" \\
  --data-binary @results.sarif`}</CodeBlock>

            <div className="mt-4 overflow-x-auto rounded-xl border border-border/50">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Constraint</th>
                    <th className="px-4 py-3 font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Authentication", "X-License-Key header carrying the organization license key. Missing or unknown keys are rejected with 401; an inactive or expired license with 403."],
                    ["Content type", "JSON. application/json, application/sarif+json, and application/vnd.sarif+json are accepted; anything else returns 415."],
                    ["Body size", "10 MiB on Credits, 50 MiB on Enterprise. An oversized body is rejected with 400."],
                    ["JSON nesting depth", "128 levels. Deeper documents are rejected with 400."],
                    ["Concurrency", "Three uploads in flight per organization. Beyond that the API returns 429 with a Retry-After header."],
                    ["Metering", "Credits uploads consume an available credit or a scan receipt; without one the API returns 402. Enterprise uploads are unlimited."],
                    ["Report format", "SARIF 2.1.0 or a native MetricGuard JSON report containing findings. An unrecognized report shape returns 422; the public summary format is rejected because it lacks finding data."],
                    ["Retention", "Hosted reports are normally retained for 90 days."],
                  ].map(([constraint, value]) => (
                    <tr key={constraint} className="border-t border-border/40">
                      <td className="px-4 py-3 align-top font-medium">{constraint}</td>
                      <td className="px-4 py-3 align-top text-muted-foreground">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Treat 429 as back-pressure rather than failure: wait for the interval in{" "}
              <code className="font-mono text-xs">Retry-After</code> and retry the same payload.
              Dashboard read endpoints are separately rate-limited, so a polling integration
              should read on a schedule rather than in a tight loop. Uploads require HTTPS except
              for loopback development addresses.
            </p>
          </section>

          <section>
            <SectionHeading id="suppression" kicker="Triage" title="Suppression & baselines">
              Four layers, increasing in scope.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="text-base font-semibold">Inline suppression</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Add a comment on the flagged line or the line above. Both{" "}
                  <code className="font-mono text-xs">metricguard:ignore</code> and{" "}
                  <code className="font-mono text-xs">noqa: MG-*</code> are honored across every
                  language, using that language&apos;s comment syntax:{" "}
                  <code className="font-mono text-xs">#</code>,{" "}
                  <code className="font-mono text-xs">//</code>,{" "}
                  <code className="font-mono text-xs">--</code>, or a{" "}
                  <code className="font-mono text-xs">/* … */</code> block.
                </p>
                {/* Internal rule-reference task: extend ruleId chip to docs page so rule-specific
                    snippets show the red-dot identity treatment matching the landing X-Ray. */}
                <CopyCodeBlock
                  code={`counter.labels(user_id=request.user.id).inc()  # metricguard:ignore`}
                  ruleId="MG-PY-001"
                />
                <p className="mt-3 mb-2 text-sm text-muted-foreground">
                  The same directive in the other comment styles:
                </p>
<CodeBlock>{`// Go, Java, C#, TypeScript, JavaScript, Rust, Kotlin, Scala, Swift
counter.WithLabelValues(userID).Inc() // metricguard:ignore

// Scoped to one rule instead of the whole line
counter.WithLabelValues(userID).Inc() // noqa: MG-GO-SSA-001

-- SQL, Lua
SELECT user_id AS label FROM events; -- metricguard:ignore

/* C, C++, and any C-style block comment */
prometheus::BuildCounter().Labels({{"user", user_id}}); /* metricguard:ignore */`}</CodeBlock>
                <aside className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-muted-foreground">
                  <p>
                    <strong className="text-foreground">A bare comment silences everything on
                    the line.</strong>{" "}
                    <code className="font-mono text-xs">noqa</code> with no rule identifiers after
                    it suppresses every MetricGuard rule at that line, following the Python
                    convention. That is rarely what a reviewer intends, and it hides future
                    findings on the same line. Prefer the scoped form{" "}
                    <code className="font-mono text-xs">noqa: MG-PY-001</code> or the
                    engine-namespaced <code className="font-mono text-xs">metricguard:ignore</code>.
                  </p>
                  <p className="mt-2">
                    Audit an existing codebase with{" "}
                    <code className="font-mono text-xs">--warn-bare-noqa</code>, which prints a
                    once-per-scan count of findings silenced that way, and enforce the scoped form
                    in CI with <code className="font-mono text-xs">--strict-suppress</code>, which
                    exits 2 when a bare comment fires.
                  </p>
                </aside>
              </div>

              <div>
                <h3 className="text-base font-semibold">Path exclusion</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Exclude whole paths with a{" "}
                  <code className="font-mono text-xs">.metricguardignore</code> file, using
                  gitignore-style patterns. MetricGuard reads it from the scan root and from the
                  directory holding your <code className="font-mono text-xs">metricguard.yml</code>,
                  and adds those patterns to{" "}
                  <code className="font-mono text-xs">ignored_paths</code> from the config file
                  rather than replacing them. It is a separate file from{" "}
                  <code className="font-mono text-xs">.gitignore</code>, which MetricGuard does
                  not read for this purpose.
                </p>
<CodeBlock>{`# .metricguardignore — blank lines and # comments are ignored
**/generated/**
**/*.pb.go
docs/examples/**`}</CodeBlock>
                <p className="mt-2 text-xs text-muted-foreground">
                  Excluding a path removes it from the scan entirely, so nothing in it can be
                  proved either way. Prefer inline suppression or a baseline when you want the
                  finding recorded but not gating.
                </p>
              </div>

              <div>
                <h3 className="text-base font-semibold">Baseline (legacy debt)</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Snapshot today&apos;s findings, then only fail on new ones. A baseline records
                  each occurrence by a content hash of its sink line (SARIF{" "}
                  <code className="font-mono text-xs">partialFingerprints.primaryLocationLineHash</code>),
                  which stays the same when lines above the sink are added or removed. A new sink that shares an existing
                  finding&apos;s line-agnostic fingerprint is still reported. Dashboard baselines
                  apply per branch: an upload uses its own branch&apos;s baseline, else the{" "}
                  <code className="font-mono text-xs">main</code> baseline.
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
            <SectionHeading id="codeowners" kicker="Operations" title="Team attribution via CODEOWNERS">
              MetricGuard resolves an owner for every finding from the repository&apos;s own
              CODEOWNERS file, so triage routing and per-team policy need no second mapping to
              maintain.
            </SectionHeading>

            <div className="space-y-6">
              <div>
                <h3 className="mb-2 text-base font-semibold">How the owner is resolved</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>
                    MetricGuard looks for{" "}
                    <code className="font-mono text-xs">.github/CODEOWNERS</code>, then{" "}
                    <code className="font-mono text-xs">CODEOWNERS</code> at the repository root,
                    then <code className="font-mono text-xs">docs/CODEOWNERS</code>. The first
                    file found is the only one used, matching GitHub&apos;s own precedence.
                  </li>
                  <li>
                    Rules are evaluated in file order and the last matching rule wins, again
                    matching GitHub. A rule with no owners clears any earlier match, so an
                    explicitly unowned path stays unowned.
                  </li>
                  <li>
                    The resolved primary owner lands on the finding as{" "}
                    <code className="font-mono text-xs">owner</code>, with any additional owners
                    recorded alongside it and surfaced through{" "}
                    <code className="font-mono text-xs">ownership_status</code> in the JSON
                    report.
                  </li>
                  <li>
                    The executive report groups findings and modeled impact by owner, and the
                    dashboard filters by team, so both read from the same attribution.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Gating per team</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  A policy scope can target a CODEOWNERS team directly, and{" "}
                  <code className="font-mono text-xs">require_owner</code> turns a coverage gap
                  into a failure instead of a silent pass. It is off by default so that a
                  repository without CODEOWNERS hygiene is never blocked without asking.
                </p>
<CodeBlock>{`# metricguard-policy.yml
version: 1
fail_on: high
require_owner: true          # team-scoped rules fail when a matching finding has no owner

scopes:
  - team: "@platform-observability"
    fail_on: high
    max_cost_usd: 200`}</CodeBlock>
                <p className="mt-2 text-xs text-muted-foreground">
                  Write the team exactly as CODEOWNERS does, including the leading{" "}
                  <code className="font-mono text-[11px]">@</code>. Path scopes and team scopes
                  can be combined in the same policy; each finding is evaluated against every
                  scope it matches.
                </p>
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
                  Go, TypeScript, C#, and Java each accept their own list; C# names its key{" "}
                  <code className="font-mono text-xs">extra_sink_namespaces</code> while the
                  others use <code className="font-mono text-xs">extra_sink_packages</code>.
                </p>
                <CodeBlock>{`# metricguard.yml
go:
  extra_sink_packages:
    - github.com/myorg/internal-metrics
    - github.com/myorg/observability/wrapper

ts:
  extra_sink_packages:
    - "@myorg/observability"
    - "@myorg/metrics-client"

csharp:
  extra_sink_namespaces:      # note the different key name for C#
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
  - "vendor_tests"

baseline_file: metricguard-baseline.json

python:
  monitored_functions: [labels, with_label_values]
  dangerous_keywords: [user_id, request_id, trace_id, email]

yaml:
  dangerous_label_keys: [user_id, customer_id, request_id]

go:
  extra_sink_packages: [github.com/myorg/internal-metrics]

ts:
  extra_sink_packages: ["@myorg/observability"]

csharp:
  extra_sink_namespaces: [MyOrg.Telemetry]

java:
  extra_sink_packages: [com.myorg.metrics]

edition:
  rich_output: true`}</CodeBlock>
            <p className="mt-3 text-xs text-muted-foreground">
              Unknown keys are rejected rather than ignored, so a typo fails fast instead of
              silently disabling a control. Note that vendored third-party source is deliberately
              not ignored by default: vendored code compiles into the shipped binary and emits
              real metrics, so excluding it hides confirmed risks. Scope an exclusion to the
              directory you actually mean.
            </p>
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

            <div className="mb-5 space-y-3 rounded-xl border border-border/60 bg-muted/20 p-5 text-sm text-muted-foreground">
              <h3 className="font-semibold text-foreground">Proxies and private certificate authorities</h3>
              <p>
                MetricGuard makes every outbound call — license activation, credit reservation,
                report upload, and live provider queries — through the Python standard library,
                and installs no proxy or TLS handling of its own. Standard-library behavior
                therefore applies unchanged: <code className="font-mono text-xs">HTTPS_PROXY</code>{" "}
                and <code className="font-mono text-xs">NO_PROXY</code> are honored for routing,
                and <code className="font-mono text-xs">SSL_CERT_FILE</code> or{" "}
                <code className="font-mono text-xs">SSL_CERT_DIR</code> is how a private
                certificate authority bundle is trusted. Certificate verification is never
                disabled and there is no option to disable it.
              </p>
              <p>
                Subprocess analyzers are a separate matter: they are local static analyzers that
                read files and write results, and the pattern layer runs with its own telemetry
                switched off. Your language toolchains — Go modules, Maven, npm, NuGet — do reach
                the network during dependency resolution and follow their own proxy configuration,
                not MetricGuard&apos;s.
              </p>
            </div>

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
              analysis. Published timing and cache-size figures are withheld until they are
              re-measured on the shipping release; the guidance below covers what to cache, how
              to keep ephemeral runners warm, and which controls change the cost of a scan.
            </SectionHeading>

            <div className="space-y-8">
              {SHOW_PERFORMANCE_BENCHMARKS && (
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
              )}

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

              {SHOW_PERFORMANCE_BENCHMARKS && (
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
              )}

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

              {SHOW_PERFORMANCE_BENCHMARKS && (
              <div>
                <h3 className="mb-2 text-base font-semibold">Benchmark: scan time vs repo size</h3>
                <BenchmarkChart />
              </div>
              )}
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
