export type FaqEntry = {
  q: string;
  a: string;
};

export type FaqCategory = {
  id: string;
  title: string;
  description: string;
  entries: FaqEntry[];
};

export const FAQ_CATEGORIES: FaqCategory[] = [
  {
    id: "concepts",
    title: "What is MetricGuard?",
    description:
      "The problem we solve and the surface area of the scanner.",
    entries: [
      {
        q: "What does MetricGuard actually do?",
        a: "MetricGuard is a static code scanner that finds places where unbounded runtime values — UUIDs, user IDs, request IDs, emails, IP addresses — leak into Prometheus, OpenTelemetry, Datadog, or CloudWatch metric labels. Each unique label value creates a new time series, and at scale that's the difference between a $400/month bill and a $47,000/month bill. We catch it during code review instead of at 3 AM in production.",
      },
      {
        q: "What's a cardinality explosion or 'Denial of Wallet'?",
        a: "If your label is something like user_id and you have a million users, you get a million active time series for that one metric. Modern observability vendors price by cardinality, so this becomes a runaway invoice (and usually a Prometheus / Mimir crash too). 'Denial of Wallet' is the industry nickname — same shape as a denial-of-service attack, but the resource being exhausted is your monitoring bill.",
      },
      {
        q: "Which languages does the scanner support?",
        a: "22: Go, Python, TypeScript, JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, and JSON. Each language has at least a Semgrep rule layer; 22 also have a tree-sitter DFA engine, and 5 have a full inter-procedural SSA taint analyzer (Go, TypeScript, C#, Java, Python).",
      },
      {
        q: "Which observability platforms does it know about?",
        a: "36 platforms across six categories. Cloud-native monitoring: AWS CloudWatch, AWS X-Ray, AWS Lambda Powertools, Azure Monitor / Application Insights, GCP Cloud Monitoring, Cloudflare Analytics Engine. Metric stores & TSDBs: Prometheus, InfluxDB, Graphite, QuestDB, Wavefront. APM & vendor observability: Datadog, New Relic, Dynatrace, Splunk / SignalFx, Honeycomb, AppDynamics, Instana, Elastic APM, Sentry. Instrumentation libraries: OpenTelemetry, OpenCensus, OpenTracing, Micrometer, Dropwizard Metrics, MicroProfile Metrics, Kamon. Protocols & agents: StatsD, Telegraf. Product analytics & event platforms: Mixpanel, Amplitude, Segment, PostHog, LaunchDarkly, k6, Axiom. Detection is wired to SDK call shapes, so adding a new platform is a small rules update — not a rewrite.",
      },
      {
        q: "Is MetricGuard open source?",
        a: "No. The CLI is distributed as a compiled binary with embedded rules and engines, with an Open Core model: the marketing site, examples, and integration docs are public, but the engine itself is proprietary. Pricing covers the engine, hosted dashboard, and ongoing rule updates.",
      },
    ],
  },
  {
    id: "how-it-works",
    title: "How it works",
    description:
      "The detection pipeline and the trade-offs that drive it.",
    entries: [
      {
        q: "What's the five-layer architecture?",
        a: "Layer 1 — Semgrep AST patterns: ~1,910+ rules across 22 languages doing fast forward-scan candidate detection. Deliberately broad. Layer 2 — DFA backward tracing: 22 tree-sitter engines that walk a variable's assignments backward inside a single file to prove it's bounded (enum, switch/case, const, known-bounded name). This is where most false positives die. Layer 3 — SSA inter-procedural taint analysis: 5 heavy engines (Go, TypeScript, C#, Java, Python) that build a call graph and trace taint across function and module boundaries. This is how cross-module wrappers get caught. Layer 4 — Infrastructure & cloud SDK scanners: YAML / JSON / TOML for Prometheus rules, OpenTelemetry config, Telegraf, CloudWatch EMF, plus proactive scanners for AWS / GCP / Azure metric SDKs. Layer 5 — Signal Quality classification & post-processing: 80+ heuristics sort findings into TRUE DANGER / NEEDS REVIEW / NOISE, the NR Source Resolver does cross-function variable tracing on borderline cases, and the FinOps calculator attaches a dollar impact estimate to every finding. Layer 1 finds, Layers 2–4 prove, Layer 5 ranks and reports.",
      },
      {
        q: "What's the difference between DFA and SSA?",
        a: "DFA (Data Flow Analysis) traces a variable backward through a single file using the tree-sitter AST. It's fast (~30 ms per file) and is the workhorse for false-positive suppression — 'this variable is assigned from a switch over a known enum, mark SAFE'. SSA (Static Single Assignment) is heavier: it builds an inter-procedural call graph in SSA form and traces taint across functions and modules. It's how we catch the case where a wrapper helper in package A passes user input through to a metric library in package B. DFA runs everywhere; SSA runs on Go, TypeScript, C#, Java, and Python.",
      },
      {
        q: "Which languages have an SSA engine?",
        a: "Five: Go SSA (built on `go/ssa`, 154+ sinks, 90.9% on benchmark v11), TypeScript SSA (built on the TypeScript Compiler API with full type resolution, ~113 sinks), C# SSA (Roslyn-based, ~120 sinks across the .NET observability ecosystem), Java SSA (Eclipse JDT, ~350 sinks covering Micrometer, OpenTelemetry, Dropwizard, etc.), and Python SSA (in-process AST-based cross-module taint, ~93%+ on real-world repos). All five run in parallel as a prescan before per-file workers start, and any finding 'validated_by' an SSA engine is held to a higher trust bar than DFA-only findings.",
      },
      {
        q: "What precision and recall does it actually achieve?",
        a: "Validated against a 20,000+ trap corpus and 1,500+ open-source repositories: 93.69% precision, 96.53% recall, 94.4% false-positive suppression. The SSA-validated subset hits ~99% precision because we have a real proof. The headline numbers are deliberately the global ones, including weaker languages — we'd rather under-promise than ship marketing math.",
      },
      {
        q: "Why isn't precision 100%?",
        a: "Two reasons. First, dynamic languages (Python, JavaScript, Ruby) have runtime-only behavior that no static analyzer can fully prove without execution. Second, some patterns require whole-program analysis that doesn't scale to monorepos in a CI window. The 6-7% imprecision is mostly cross-module heuristics; we keep ratcheting it down with every release.",
      },
      {
        q: "What is the ORM Schema Registry?",
        a: "An optional layer that reads your data model definitions — Prisma schema files, GORM struct tags, JPA @Enumerated annotations, EF Core model types — and uses them as a bounded-value source of truth. If your schema declares OrderStatus as an enum with five values, we suppress findings on order.status with a clear 'proven bounded by ORM schema' reason.",
      },
      {
        q: "What is the Signal Quality classifier?",
        a: "After all engines run, every finding is sorted into TRUE DANGER, NEEDS REVIEW, or NOISE based on 80+ heuristics — span attribute detection, logging context, bounded-name patterns, ORM schema validation, and more. It hits 97.9% accuracy on our audit corpus and is the reason teams can act on the report instead of triaging it.",
      },
      {
        q: "What's the Semantic Import Gate?",
        a: "Before scanning a file, we check whether it imports any metrics or observability library. If a file can't possibly emit a metric, we skip it. This single rule eliminates a huge fraction of naming-coincidence false positives — a variable called user_id in a request DTO isn't a metric label.",
      },
      {
        q: "How is this different from Semgrep, SonarQube, or a regular linter?",
        a: "Semgrep alone catches the syntax but generates a lot of noise — it has no proof of boundedness. SonarQube is a generalist quality tool. Linters check style. MetricGuard is purpose-built for cardinality: Semgrep is just our first stage, and every finding is then verified by DFA or SSA before it reaches you. That's why our precision baseline is 93%+ rather than 30-40%.",
      },
      {
        q: "Does it work on monorepos? Can it scan only changed files?",
        a: "Yes to both. Add --diff origin/main to scan only files changed against a base ref, or --staged to scan only what git add-ed for a pre-commit hook. The scanner uses ProcessPoolExecutor for true CPU parallelism and auto-tunes the worker pool from CPU + RAM (configurable via --workers).",
      },
      {
        q: "What do TRUE DANGER, NEEDS REVIEW, and NOISE actually mean?",
        a: "Every finding is classified by the Signal Quality layer. TRUE DANGER means we have a high-confidence chain of evidence — the value is unbounded and reaches a metric sink. Fix these first; they cost money in production. NEEDS REVIEW means the chain is plausible but we couldn't fully prove it (e.g. a parameter we couldn't trace across a dynamic boundary) — a human should glance at it. NOISE means the value is provably bounded or the call site isn't actually a metric — these are suppressed from the report by default but visible with --verbose if you want to audit our reasoning.",
      },
      {
        q: "How are cross-module 'metric wrapper' helpers detected?",
        a: "Two paths. The SSA engines build an inter-procedural call graph and follow taint through function boundaries automatically. For pattern cases that don't need full SSA, a separate MG-WRAPPER-CALL heuristic flags any function call where the name contains a metric keyword and an argument is a dangerous variable. If you have an internal wrapper library, point the engine at it with go.extra_sink_packages, csharp.extra_sink_namespaces, or java.extra_sink_packages in metricguard.yml — the SSA engines will then treat your wrapper APIs as first-class metric sinks.",
      },
      {
        q: "What's the ORM Schema Registry?",
        a: "An optional layer that reads your data-model definitions — Prisma schema files, GORM struct tags, JPA `@Enumerated` annotations, EF Core model types — and uses them as a bounded-value source of truth. If your schema declares OrderStatus as an enum with five values, we suppress findings on `order.status` with a clear 'proven bounded by ORM schema' reason in the SARIF output. It's the single biggest reason our precision on schema-aware codebases is high.",
      },
      {
        q: "What about cloud-provider metric SDKs?",
        a: "Layer 4 includes proactive scanners for AWS CloudWatch (boto3 / Python and the AWS SDK), GCP Cloud Monitoring (Python and Go SDKs), and Azure App Insights (Python and C#). They scan even when there are zero Semgrep findings, because the SDK call shapes are stable enough to detect cardinality risks directly without needing pattern matching first.",
      },
      {
        q: "Why is precision per-language different?",
        a: "Static languages with strong type systems and explicit enums score highest — SQL hits 100%, Ruby and YAML are above 99%, Rust and HCL above 98%. Dynamic languages and TypeScript-with-`any` are the hardest because we have less ground truth to prove bounds. Current per-language scorecard runs from 84.8% (TypeScript) to 100% (SQL), and we ratchet weaker languages up every release with new DFA bounded-name patterns and SSA sinks.",
      },
      {
        q: "What does the rule ID prefix tell me?",
        a: "Each rule ID names its source layer. MG-PY-* / MG-GO-* / MG-TS-* / etc. are language-specific Semgrep rules. MG-PY-DFA-* are Python DFA findings. MG-GO-SSA-* / MG-TS-SSA-* / MG-CS-SSA-* / MG-JAVA-SSA-* are SSA-validated findings. MG-YAML-* / MG-JSON-EMF-* are infra scanners. MG-AWS-PY-* / MG-GCP-PY-* / MG-AZR-PY-* are cloud SDK scanners. MG-WRAPPER-CALL is the cross-module wrapper heuristic. Run `metricguard rules explain <ID>` for severity, archetype, and a before/after fix.",
      },
      {
        q: "Will it scan generated code (proto, gRPC stubs, etc.)?",
        a: "By default, no. The shipped .metricguardignore excludes node_modules, vendor, dist, build directories, OTel semconv files, and minified JS. You can extend it with extend_ignored_dirs in metricguard.yml or add `# metricguard:ignore-file` to a generated file. Auto-generated metrics inside `.pb.go` files specifically are downgraded by an MG-WRAPPER-CALL guard so they don't pollute your report.",
      },
    ],
  },
  {
    id: "install",
    title: "Install & integration",
    description:
      "Getting MetricGuard into a developer machine and a CI pipeline.",
    entries: [
      {
        q: "How do I install it?",
        a: "pip install metricguard. Requires Python 3.11+. Works on macOS (including Apple Silicon), Linux, and Windows. The default install is pure Python; pip install \"metricguard[pro]\" pulls in semgrep, the tree-sitter parsers, and the Rich terminal renderer.",
      },
      {
        q: "How fast is a scan?",
        a: "Roughly 10,000 files in 60 seconds on a 10-core machine. Per-file Semgrep timeout is 60s and TS type-checking is 15s. The Go SSA engine has its own per-module budget (--ssa-timeout, default 9000s) because it does much heavier work.",
      },
      {
        q: "How do I add it to GitHub Actions?",
        a: "There's a one-line pattern: pip install \"metricguard[pro]\", run metricguard scan . with --format sarif and --pr-comment-file, then upload the SARIF via github/codeql-action/upload-sarif. The Docs page has a copy-paste workflow file. Enterprise plans add automatic PR comments and SaaS upload.",
      },
      {
        q: "What about GitLab, Jenkins, Azure DevOps?",
        a: "All three are supported via standard outputs: --format junit for the trend dashboards on each platform, --format sarif for SARIF-aware scanners, and --format json if you want to post-process. The Docs page has snippets for each.",
      },
      {
        q: "How do I suppress a finding?",
        a: "Three options, in increasing scope. Inline: add # metricguard:ignore or # noqa: MG-* on the flagged line. Baseline: snapshot today's findings into baseline.json with --create-baseline, then pass --baseline on every subsequent run — you'll only fail on new issues. Policy: define cost budgets and severity gates in metricguard-policy.yml.",
      },
      {
        q: "Can I run it inside Docker?",
        a: "Yes. The official image is a multi-stage Alpine build with a non-root `appuser` and ships under 80 MB. Use it as a base for your CI image: `FROM metricguard/cli:latest` then `RUN metricguard scan /workspace --fail-on high`. For ARM64 (Graviton, Apple Silicon CI runners) the image is multi-arch — pull the same tag and Docker picks the right manifest.",
      },
      {
        q: "Does the GitHub Action post PR comments automatically?",
        a: "Yes — on Enterprise. Pass `--pr-comment-file pr.md` and the official action runs `gh pr comment` for you with an executive summary, top findings table, and one-click GitHub `suggestion` blocks for fixable issues. On Pay-as-you-Go you get the file (use it however you like) but the auto-comment integration is gated to Enterprise.",
      },
      {
        q: "How do scan-over-scan deltas work?",
        a: "Pass `--previous-scan last-report.json` and the report adds a 'What's New Since Last Scan' block: new findings, resolved findings, cost change, and per-team regressions. It's how the SaaS dashboard renders the trend timeline and how the executive report shows progress sprint over sprint.",
      },
      {
        q: "Can I get Slack or Jira alerts on critical findings?",
        a: "Yes — Enterprise. Wire your Slack webhook and Jira project from the dashboard's Integrations page; on every `--upload`, the API parses the SARIF, applies your minimum severity threshold, and posts a digest to Slack and/or auto-creates Jira tickets routed by CODEOWNERS team. Both have a per-tenant min_severity knob so noise stays out of your channel.",
      },
      {
        q: "What does the SaaS dashboard give me?",
        a: "A team leaderboard ranked by estimated monthly cost contribution, a trend chart of findings + cost over time, the full findings table with per-finding evidence and remediation, scan history, integrations (Slack, Jira), and the policy editor. The dashboard reads from the same SARIF you upload via `--upload`, so everything you see locally in the CLI is what shows up there.",
      },
    ],
  },
  {
    id: "pricing",
    title: "Pricing & credits",
    description: "How billing works on Pay-as-you-Go and Enterprise.",
    entries: [
      {
        q: "How does the credit system work?",
        a: "Pay-as-you-Go is one credit per scan. You can buy them in bundles: 1/$25, 5/$100, 10/$200, 25/$400, 50/$800. Credits never expire. Each scan reserves a credit before running and finalizes it after the report is produced — if the API is unreachable, the scan is blocked and zero credits are charged.",
      },
      {
        q: "What's the difference between Pay-as-you-Go and Enterprise?",
        a: "All paid tiers get the same scanning engines — every DFA, every SSA, every rule. Enterprise adds unlimited scans, the offline 30-day JWT, --upload to your SaaS dashboard, --staged / --diff-report / --pr-comment-file, the GitHub Action, JUnit XML reporting, Jira and Slack alerting, and live API pricing for the FinOps Calculator.",
      },
      {
        q: "Do credits expire?",
        a: "No. Buy a bundle once, use it whenever you need it. There's no monthly commitment and no auto-renewal — you only pay when you scan.",
      },
      {
        q: "What counts as one scan?",
        a: "One CLI invocation. metricguard scan . on a 200-module monorepo with millions of lines is still one credit. We charge per run, not per file or per module.",
      },
      {
        q: "Can I upgrade from Pay-as-you-Go to Enterprise?",
        a: "Yes. From the dashboard you can move to Enterprise at $800/month at any time; unused credits stay on your wallet for emergency use even after you upgrade.",
      },
      {
        q: "How are the dollar-cost estimates calculated?",
        a: "Every finding gets an `EconomicImpact` block with estimated monthly cost based on real platform pricing — Datadog custom metrics tier, CloudWatch detailed-monitoring rates, Prometheus storage cost per active series, GCP Monitoring SKU. The calculator multiplies your estimated cardinality (10k / 100k / 1M depending on the tainted source) by the per-series cost on each platform. On Enterprise you can wire live API pricing so the numbers reflect your actual contract rather than list pricing.",
      },
      {
        q: "What's the `fix_priority_score`?",
        a: "A single number per finding combining estimated cost, blast radius, and effort. The executive report uses it to build the Quick Wins section (high impact + low effort) and the Sprint Plan (effort buckets, with cluster grouping so a wave of similar fixes lands in one PR). It's how teams decide what to fix this sprint vs. defer.",
      },
      {
        q: "Can I trial Enterprise without paying?",
        a: "Yes. Sign up, click Start Enterprise Trial, and you get a 14-day Enterprise JWT plus full access to the SaaS dashboard. No credit card up front. After day 14 the org reverts to Pay-as-you-Go (credits-based) unless you complete checkout.",
      },
    ],
  },
  {
    id: "privacy",
    title: "Privacy, security & licensing",
    description: "What leaves your machine, what stays, and how the license works.",
    entries: [
      {
        q: "Can I run MetricGuard offline or in an air-gapped environment?",
        a: "Yes — on the Enterprise plan. The Enterprise license is delivered as a 30-day signed JWT (with a 7-day grace period after expiry), so the CLI runs without network access at all. Full DFA and SSA analysis, all 22 languages, every output format. The only thing that requires network is --upload to push results to your SaaS dashboard, which is naturally not available in an air-gapped setup.",
      },
      {
        q: "Does MetricGuard send my source code anywhere?",
        a: "Source code is analyzed locally and never transmitted. On the Enterprise plan the CLI is fully offline (see the air-gap question above). On Pay-as-you-Go we exchange small JSON messages with the credits API to reserve and finalize one credit per scan, but those messages contain billing metadata only — repository names, scan IDs, counts — never source. --upload is the only feature that ever transmits findings, and it's opt-in.",
      },
      {
        q: "What happens when the license expires?",
        a: "Enterprise JWTs are good for 30 days. After expiry, the CLI keeps working for 7 more days of grace so a brief network outage or a forgotten renewal can't block your CI. After day 37 the CLI prompts you to refresh the license; scanning is paused until you do.",
      },
      {
        q: "What output formats are supported?",
        a: "Table (default, human-readable), JSON (machine-readable for dashboards), SARIF 2.1.0 (GitHub Code Scanning, Defender, etc.), and JUnit XML (Jenkins, GitLab, Azure DevOps). Pick with --format and write to disk with --output.",
      },
      {
        q: "What's a SARIF file and why should I care?",
        a: "SARIF — Static Analysis Results Interchange Format — is the standard JSON schema GitHub Code Scanning uses to render findings as PR annotations. Run metricguard scan . --format sarif --output mg.sarif, upload via github/codeql-action/upload-sarif, and findings show up inline on the PR with a one-click rule explanation.",
      },
      {
        q: "Can MetricGuard generate SOC 2 / ISO 27001 evidence?",
        a: "Yes. Pass --evidence audit.md and the CLI produces a timestamped attestation with scan metadata, policy hash, finding inventory, and report integrity hash. It's designed to be dropped straight into your audit folder.",
      },
      {
        q: "I think you flagged a false positive — what do I do?",
        a: "Three steps. First, unblock yourself with an inline # metricguard:ignore so CI passes. Second, if it's an enum or schema field, add the ORM schema or extend the bounded-name list in metricguard.yml. Third, file a GitHub issue with the snippet — we run monthly precision audits and FP reports get fixed in the next sprint.",
      },
      {
        q: "Can I route findings to specific teams?",
        a: "Yes. We parse your CODEOWNERS file and attach an owner field to every finding. Combined with the executive report, that gives a per-team leaderboard of cost contribution and a Sprint Plan grouped by owner — useful for both routing fixes and reporting up.",
      },
      {
        q: "What logs are written and is anything sensitive masked?",
        a: "All slog output passes through a MaskingHandler that redacts license keys, Stripe IDs, webhook secrets, and JWTs via regex before anything hits stdout, stderr, or a log file. We also use explicit `SafePrefix()` at known sensitive call sites as defense in depth. The CLI defaults to ERROR-level logging; per-engine warnings live in the JSON report's `ssa_engines.<engine>.errors[]` block, not on stderr — you only see noise if you ask for it with `--verbose`.",
      },
      {
        q: "What's the support SLA on Enterprise?",
        a: "Priority support with a 1-business-day first-response SLA, plus a private Slack Connect channel for live triage. We also commit to a 30-day SLA on rule fixes — if you report a precision regression, the fix lands in the next release.",
      },
    ],
  },
];
