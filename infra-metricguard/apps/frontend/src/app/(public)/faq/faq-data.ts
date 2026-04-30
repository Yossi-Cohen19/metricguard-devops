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
        a: "Prometheus, OpenTelemetry, Datadog, CloudWatch, Azure Monitor, GCP Cloud Monitoring, StatsD, InfluxDB, Telegraf, Micrometer, New Relic, Dynatrace, Splunk, and Honeycomb. The detectors are wired to the SDK call shapes, so adding a new platform is a small rules update — not a rewrite.",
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
        q: "What's the three-layer architecture?",
        a: "Layer 1 is Semgrep — fast pattern matching across all 22 languages, ~1,910+ rules. It's deliberately broad: catches every plausible candidate, including some false positives. Layer 2 is the Deep Scan: 22 DFA backward-tracers and 5 SSA inter-procedural taint analyzers that prove whether a value is actually unbounded. Layer 3 is the infrastructure scanners — YAML, JSON, TOML, and cloud SDK config (Prometheus rules, Telegraf, CloudWatch EMF). Layer 1 finds, Layer 2 proves, Layer 3 catches the config-side mistakes.",
      },
      {
        q: "What's the difference between DFA and SSA?",
        a: "DFA (Data Flow Analysis) traces a variable backward through a single file using the tree-sitter AST. It's fast (~30 ms) and great at suppressing false positives — 'this variable is assigned from a switch over a known enum, mark SAFE'. SSA (Static Single Assignment) is heavier: it builds an inter-procedural call graph and traces taint across functions and modules. It's how we catch the case where a wrapper helper in package A passes user input through to a metric library in package B.",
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
    ],
  },
];
