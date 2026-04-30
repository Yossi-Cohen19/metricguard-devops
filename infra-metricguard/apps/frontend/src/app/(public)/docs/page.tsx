import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Terminal, FileText, GitPullRequest, ShieldCheck } from "lucide-react";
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
  { id: "install", label: "Install & requirements" },
  { id: "cli-reference", label: "CLI reference" },
  { id: "scan-flags", label: "scan flag reference" },
  { id: "output-formats", label: "Output formats" },
  { id: "ci-cd", label: "CI/CD integration" },
  { id: "suppression", label: "Suppression & baselines" },
  { id: "config", label: "Configuration file" },
  { id: "env-vars", label: "Environment variables" },
  { id: "troubleshooting", label: "Troubleshooting" },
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
            MetricGuard CLI Reference
          </h1>
          <p className="mt-4 max-w-3xl text-lg text-muted-foreground">
            Everything you need to install, run, and integrate the scanner. The flag
            reference below is generated from the same argparse definitions that power{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              metricguard --help
            </code>
            .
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
            <SectionHeading id="quickstart" kicker="Step 1" title="Quickstart">
              Three commands to go from zero to a passing CI gate.
            </SectionHeading>
            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: Terminal,
                  title: "Install",
                  cmd: "pip install metricguard",
                  body:
                    "Pure-Python install with optional native engines. Works on macOS (incl. Apple Silicon), Linux, and Windows.",
                },
                {
                  icon: FileText,
                  title: "Scan",
                  cmd: "metricguard scan .",
                  body:
                    "Dispatches the right scanner per language. Parallel by default; tuned by CPU and RAM.",
                },
                {
                  icon: ShieldCheck,
                  title: "Gate CI",
                  cmd: "metricguard scan . --fail-on high",
                  body:
                    "Exits non-zero on any high-severity finding. Drop into GitHub Actions, GitLab, Jenkins, or any pipeline.",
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
            <SectionHeading id="install" kicker="Setup" title="Install & requirements">
              MetricGuard ships as a single Python package with optional native helpers.
            </SectionHeading>

            <div className="space-y-4">
              <div>
                <h3 className="mb-2 text-base font-semibold">Standard install</h3>
                <CodeBlock>{`# Requires Python 3.11+
pip install metricguard

metricguard --version
metricguard health`}</CodeBlock>
              </div>

              <div>
                <h3 className="mb-2 text-base font-semibold">Full install (Pro extras)</h3>
                <p className="mb-2 text-sm text-muted-foreground">
                  Pulls in <code className="font-mono">semgrep</code>, tree-sitter parsers, and{" "}
                  <code className="font-mono">rich</code> for premium terminal output.
                </p>
                <CodeBlock>{`pip install "metricguard[pro]"`}</CodeBlock>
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
      - run: pip install "metricguard[pro]"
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
    - pip install "metricguard[pro]"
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
        sh 'pip install "metricguard[pro]"'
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
  rich_output: true
  show_upsell: true`}</CodeBlock>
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
