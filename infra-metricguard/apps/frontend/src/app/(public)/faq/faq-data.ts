import { SHARED_TRUST_NUMBERS } from "@/lib/marketing/trust-numbers";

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
      "The problem MetricGuard addresses and the scope of the scanner.",
    entries: [
      {
        q: "What does MetricGuard actually do?",
        a: "MetricGuard is a shift-left FinOps and observability scanner that detects metric cardinality explosions in source code before they reach production. Across 22 programming languages and 36 observability platforms — Prometheus, OpenTelemetry, Datadog, CloudWatch, Azure Monitor, GCP Monitoring, and 30 more — it identifies unbounded runtime values such as UUIDs, user IDs, request IDs, emails, and IP addresses that, when bound to metric labels or tags, inflate a single counter into millions of unique time series. Every finding is annotated with an estimated monthly cost based on real platform pricing, routed to the responsible team via CODEOWNERS, and emitted as SARIF, JUnit, or JSON for native CI/CD enforcement. Engineering, platform, and FinOps teams see the financial and operational risk at pull-request time — not in the next monitoring invoice or on-call page.",
      },
      {
        q: "What is a cardinality explosion (\"Denial of Wallet\")?",
        a: "A cardinality explosion occurs when a metric label or tag is bound to an unbounded runtime value, so each unique value creates a separate active time series. A counter labelled with user_id across one million users produces one million time series — and modern observability vendors (Datadog, Chronosphere, Grafana Cloud, New Relic) bill by active cardinality. The financial impact is a runaway invoice; the operational impact is typically a Prometheus, Mimir, or Cortex outage as the time-series database exhausts memory. The industry refers to the failure mode as \"Denial of Wallet\": the same shape as a denial-of-service attack, but the exhausted resource is the monitoring budget rather than CPU or bandwidth.",
      },
      {
        q: "Which programming languages does the scanner support?",
        a: "Twenty-two: Go, Python, TypeScript, JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, and JSON. Every language is covered by Semgrep rules and a DFA engine (of the 22 DFA engines, 12 are tree-sitter-wired at runtime; the rest use Python AST, Go SSA IR, regex, or parser-based dict walks); five (Go, TypeScript, C#, Java, Python) additionally ship a full inter-procedural SSA taint analyser for cross-module wrapper detection.",
      },
      {
        q: "Which observability platforms does it know about?",
        a: "36 platforms across six categories. Cloud-native monitoring: AWS CloudWatch, AWS X-Ray, AWS Lambda Powertools, Azure Monitor / Application Insights, GCP Cloud Monitoring, Cloudflare Analytics Engine. Metric stores & TSDBs: Prometheus, InfluxDB, Graphite, QuestDB, Wavefront. APM & vendor observability: Datadog, New Relic, Dynatrace, Splunk / SignalFx, Honeycomb, AppDynamics, Instana, Elastic APM, Sentry. Instrumentation libraries: OpenTelemetry, OpenCensus, OpenTracing, Micrometer, Dropwizard Metrics, MicroProfile Metrics, Kamon. Protocols & agents: StatsD, Telegraf. Product analytics & event platforms: Mixpanel, Amplitude, Segment, PostHog, LaunchDarkly, k6, Axiom. Detection is wired to SDK call shapes, so adding a new platform is a small rules update — not a rewrite.",
      },
      {
        q: "Is MetricGuard open source?",
        a: "No. MetricGuard is distributed as a licensed Python package (PyPI wheel or Docker image), gated by Ed25519-signed JWT license tokens; the Go and C# SSA engines ship as compiled binaries. Integration documentation, the GitHub Action, examples, and the marketing site are publicly available, while the detection engines and rule packs remain proprietary and licensed. The commercial subscription covers engine licensing, the hosted SaaS dashboard, ongoing rule updates, precision audits, and enterprise support.",
      },
    ],
  },
  {
    id: "how-it-works",
    title: "How it works",
    description:
      "The detection pipeline, precision controls, and architectural trade-offs.",
    entries: [
      {
        q: "What is the five-layer architecture?",
        a: "Layer 1 — Semgrep: 2,063 rules across 22 languages perform fast forward-scan candidate detection. About 245 rules use Semgrep's AST mode (the structural query language across the tree-sitter-parseable subset of the corpus) and the remaining ~1,818 use Semgrep's generic mode for text-regex matching across paths.include globs. Coverage is deliberately broad so the deeper layers always have material to evaluate; Layer 2 DFA and Layer 3 SSA provide the precision proof regardless of whether the candidate came from an AST query or a generic-mode match. Layer 2 — DFA backward tracing: 22 DFA engines (12 tree-sitter-wired at runtime; the rest use Python AST, Go SSA IR, or regex) walk each candidate variable backward through its file, looking for proof of boundedness via enums, switch/case branches, const assignments, or known-bounded names. This layer eliminates the majority of false positives. Layer 3 — SSA inter-procedural taint analysis: five heavy engines (Go, TypeScript, C#, Java, Python) build call graphs in static-single-assignment form and trace taint across function and module boundaries — the only reliable way to detect cross-module wrapper helpers. Layer 4 — Infrastructure and cloud SDK scanners: YAML, JSON, and TOML scanners for Prometheus rules, OpenTelemetry collector configs, Telegraf, and CloudWatch EMF; proactive AWS, GCP, and Azure SDK scanners that fire even when Semgrep produces no candidates. Layer 5 — Signal Quality classification and post-processing: 80+ heuristics partition findings into TRUE DANGER / NEEDS REVIEW / NOISE, the NR Source Resolver performs cross-function variable tracing on borderline cases, the FinOps calculator attaches a dollar-impact estimate to every finding, and CODEOWNERS routes each finding to the responsible team. Layer 1 finds, Layers 2–4 prove, Layer 5 ranks and reports.",
      },
      {
        q: "What is the difference between DFA and SSA analysis?",
        a: "DFA (Data Flow Analysis) traces a variable backward through a single file — using the tree-sitter AST on the 12 tree-sitter-wired engines, and a native parser or regex on the rest. It is fast (approximately 30 ms per file) and serves as the primary false-positive suppression mechanism — for example, proving that a variable assigned from a switch over a known enum is bounded. SSA (Static Single Assignment) is heavier: it builds an inter-procedural call graph in SSA form and traces taint across function and module boundaries. SSA is required to detect cases where a helper in one package forwards user input to a metric library in another. DFA runs across all 22 languages; SSA runs on Go, TypeScript, C#, Java, and Python.",
      },
      {
        q: "Which languages have an SSA engine?",
        a: "Five. Go SSA is built on go/ssa with 154+ sinks (90.9% success on benchmark v11). TypeScript SSA is built on the TypeScript Compiler API with full type resolution and ~113 sinks. C# SSA is Roslyn-based with ~120 sinks across the .NET observability ecosystem. Java SSA is Eclipse JDT-based with ~350 sinks covering Micrometer, OpenTelemetry, Dropwizard, and similar libraries. Python SSA performs in-process AST-based cross-module taint analysis. All five engines run concurrently as a prescan before per-file workers start, and any finding validated by an SSA engine is held to a higher trust bar than DFA-only findings.",
      },
      {
        q: "What precision and recall does the scanner achieve?",
        a: `Two figures, kept separate on purpose. On the synthetic 13,000+ trap corpus (12,081 general-corpus traps across 22 languages plus 1,192 enterprise SSA traps; EC2 2026-04-06 benchmark v11) the scanner measures ${SHARED_TRUST_NUMBERS.precisionPercent} precision, 96.53% recall, and 94.4% false-positive suppression — this is a regression and precision-protection benchmark against purpose-built fixtures, not a production guarantee. On real open-source code, the last fully source-verified audit (R915, 256 repositories source-read) measured 70.94% precision / 84.34% recall; the current aggregate on real repositories is being re-measured and should be treated as unverified until a fresh source-verified scan is published. The SSA-validated subset carries an explicit inter-procedural proof per finding and is held to a higher trust bar than DFA-only findings.`,
      },
      {
        q: "Why is precision not 100%?",
        a: "Two structural reasons. First, dynamic languages (Python, JavaScript, Ruby) exhibit runtime-only behaviour that no static analyser can fully prove without execution. Second, certain detection patterns require whole-program analysis that does not scale to a monorepo within a CI window. The remaining 6–7% imprecision is concentrated in cross-module heuristics and is reduced with each release through additional DFA bounded-name patterns, expanded SSA sink coverage, and improved Signal Quality heuristics.",
      },
      {
        q: "What is the Signal Quality classifier?",
        a: "After every engine has run, each finding is partitioned into TRUE DANGER, NEEDS REVIEW, or NOISE by 80+ heuristics covering span-attribute detection, logging context, bounded-name patterns, ORM schema validation, and call-site shape. The classifier reaches 97.9% accuracy on the audit corpus and is the mechanism that lets teams act on the report rather than triage it. The NR Source Resolver performs cross-function variable tracing on borderline cases, recovering an additional 15–20% of NEEDS REVIEW findings to a definitive verdict.",
      },
      {
        q: "What is the Semantic Import Gate?",
        a: "A pre-scan filter that inspects each file's imports and skips it entirely if no metrics or observability library is present. Because such a file cannot emit a metric, no real cardinality risk exists — and the gate eliminates a substantial fraction of naming-coincidence false positives, such as a request DTO with a user_id field that has nothing to do with metric labelling.",
      },
      {
        q: "How does MetricGuard differ from Semgrep, SonarQube, or a generic linter?",
        a: `Semgrep alone matches syntax patterns but produces no proof of boundedness, leading to high false-positive rates. SonarQube is a generalist code-quality and security platform without dedicated cardinality analysis. Linters check style and surface-level correctness. MetricGuard is purpose-built for metric cardinality: Semgrep is the first stage of a five-layer pipeline, and every candidate finding is verified by DFA or SSA before it reaches the report. On the synthetic trap corpus this multi-layer design measures ${SHARED_TRUST_NUMBERS.precisionPercent} precision rather than the 30–40% typical of single-layer pattern matching.`,
      },
      {
        q: "Does the scanner support monorepos and changed-files-only mode?",
        a: "Yes. --diff <BASE_REF> scans only files changed against a base ref (suitable for pull-request gating), and --staged scans only files currently staged in git (suitable for pre-commit hooks). The scanner uses a ProcessPoolExecutor for true CPU parallelism and auto-tunes the worker pool from available CPU cores and memory; --workers overrides the default.",
      },
      {
        q: "What do TRUE DANGER, NEEDS REVIEW, and NOISE mean?",
        a: "TRUE DANGER indicates a high-confidence proof: the value is unbounded and reaches a metric sink. These findings are surfaced first and gate CI when --fail-on high is set. NEEDS REVIEW indicates a plausible but not fully proven chain — typically a parameter that could not be traced across a dynamic boundary — and is surfaced for human verification with the explicit reason for the uncertainty. NOISE indicates either provable boundedness or a non-metric call site; NOISE findings are suppressed from the default report and visible with --verbose for audit purposes.",
      },
      {
        q: "How are cross-module metric-wrapper helpers detected?",
        a: "Two complementary mechanisms. The SSA engines build an inter-procedural call graph and trace taint through function and module boundaries automatically. For pattern cases that do not require full SSA, a dedicated MG-WRAPPER-CALL heuristic flags any function call whose name contains a metric keyword and whose arguments include a tainted variable. Internal wrapper libraries can be registered as first-class metric sinks via go.extra_sink_packages, csharp.extra_sink_namespaces, or java.extra_sink_packages in metricguard.yml.",
      },
      {
        q: "What is the ORM Schema Registry?",
        a: "A planned automatic layer that ingests data-model definitions — Prisma schema files, GORM struct tags, JPA @Enumerated annotations, and EF Core model types — and treats their enum members as a bounded-value source of truth. Current status: the registry is wired into the DFA engines but resolves the wrong project root on every caller, so it has been silently empty in production since it shipped. The find_project_root helper that closes the gap has landed in metricguard/core/project_root.py; the per-DFA wiring fix is queued for a future release. Until the fix lands, ORM-bounded findings rely on regex bounded-name heuristics (KNOWN_BOUNDED_NAMES — status, region, env, tier, etc.), not schema parsing. When the wiring fix lands, a finding on order.status will be suppressed with a 'proven bounded by ORM schema' reason in the SARIF output when the underlying schema declares OrderStatus as an enum, and no configuration is required — schemas are discovered automatically within the scanned tree.",
      },
      {
        q: "What about cloud-provider metric SDKs?",
        a: "Layer 4 includes proactive scanners for AWS CloudWatch (boto3 and the AWS SDK), GCP Cloud Monitoring (Python and Go SDKs), and Azure Application Insights (Python and C#). These scanners run even when no Semgrep candidates exist, because the cloud SDK call shapes are stable enough to evaluate directly without prior pattern matching.",
      },
      {
        q: "Why does precision vary by language?",
        a: "Statically typed languages with explicit enum support score highest — SQL reaches 100%, Ruby and YAML exceed 99%, Rust and HCL exceed 98%. Dynamic languages and TypeScript code that relies on the any type are the most challenging because the static analyser has less ground truth available to prove bounds. The current per-language scorecard ranges from 84.8% (TypeScript) to 100% (SQL); weaker languages improve with every release as new DFA bounded-name patterns and SSA sinks are added. Source: benchmark v11, 12,081 traps on EC2 (2026-04-06); the numbers assume the tree-sitter grammar wheels are installed (the PyPI [pro] extra), which matches the default container image — slim images that strip the wheels fall back to per-language regex shims and have not yet been independently benchmarked.",
      },
      {
        q: "What does each rule-ID prefix tell me?",
        a: "Each rule ID encodes its source layer. MG-PY-*, MG-GO-*, MG-TS-*, etc. are language-specific Semgrep rules. MG-PY-DFA-* are Python DFA findings. MG-GO-SSA-*, MG-TS-SSA-*, MG-CS-SSA-*, and MG-JAVA-SSA-* are SSA-validated findings. MG-YAML-* and MG-JSON-EMF-* are infrastructure scanners. MG-AWS-PY-*, MG-GCP-PY-*, and MG-AZR-PY-* are cloud SDK scanners. MG-WRAPPER-CALL is the cross-module wrapper heuristic. Run metricguard rules explain <ID> for severity, archetype, and a before/after remediation example.",
      },
      {
        q: "Are generated files (protobuf, gRPC stubs, etc.) scanned?",
        a: "Not by default. The shipped .metricguardignore excludes node_modules, vendor, dist, build directories, OTel semconv files, and minified JavaScript. Additional paths can be added via extend_ignored_dirs in metricguard.yml, or per-file with a # metricguard:ignore-file directive. Auto-generated metrics inside .pb.go files are additionally downgraded by an MG-WRAPPER-CALL guard so generated code does not pollute the report.",
      },
    ],
  },
  {
    id: "install",
    title: "Install & integration",
    description:
      "Installing the CLI on developer machines and integrating it into CI/CD pipelines.",
    entries: [
      {
        q: "How do I install MetricGuard?",
        a: "pip install metricguard. Requires Python 3.11 or later. Supports macOS (including Apple Silicon), Linux (x86_64 and ARM64), and Windows. Optional native engines — Go SSA, TypeScript SSA, C# SSA, Java SSA — ship as bundled binaries; missing engines log a warning and the scan continues with the engines that are available.",
      },
      {
        q: "How fast is a scan?",
        a: "Approximately 10,000 files in 60 seconds on a 10-core machine. The per-file Semgrep timeout is 60 seconds; TypeScript type-checking is 15 seconds; the Go SSA engine has its own per-module budget (--ssa-timeout, default 14400 seconds / 4 hours) because inter-procedural analysis is substantially heavier. Worker count is auto-tuned from CPU and available memory.",
      },
      {
        q: "How do I integrate with GitHub Actions?",
        a: "Install the CLI, run metricguard scan . with --format sarif and --pr-comment-file, then upload the SARIF using github/codeql-action/upload-sarif. The /docs page provides a copy-paste workflow file. Pay-as-you-Go and Enterprise can both --upload results to the SaaS dashboard (credits consume one credit per upload; Enterprise uploads are unlimited). Enterprise additionally enables automatic PR comments via the official action and the rest of the CI/CD flag set.",
      },
      {
        q: "What about GitLab, Jenkins, and Azure DevOps?",
        a: "All three are supported via standard output formats: --format junit feeds the trend dashboards on each platform, --format sarif targets SARIF-aware scanners, and --format json supports custom post-processing. The /docs page includes copy-paste pipeline snippets for each.",
      },
      {
        q: "How do I suppress a finding?",
        a: "Three mechanisms with increasing scope. Inline: add # metricguard:ignore or # noqa: MG-* on the flagged line. Baseline: snapshot current findings into baseline.json with --create-baseline, then pass --baseline on every subsequent run to fail only on new issues. Policy: define cost budgets and severity gates in metricguard-policy.yml.",
      },
      {
        q: "Is there a Docker image?",
        a: "Yes. The official image is a multi-stage Alpine build with a non-root appuser and ships under 80 MB. Use it as a base for the CI image: FROM metricguard/cli:latest, then RUN metricguard scan /workspace --fail-on high. The image is multi-arch — pulling the same tag from an ARM64 host (Graviton, Apple Silicon CI runners) selects the correct manifest automatically.",
      },
      {
        q: "Does the GitHub Action post PR comments automatically?",
        a: "Yes, on Enterprise. Passing --pr-comment-file pr.md generates the comment payload, and the official action invokes gh pr comment with an executive summary, top-findings table, and one-click GitHub suggestion blocks for fixable issues. On Pay-as-you-Go the file is generated for downstream use, but the automated PR-comment integration is an Enterprise feature.",
      },
      {
        q: "How do scan-over-scan deltas work?",
        a: "Passing --previous-scan last-report.json adds a What's New Since Last Scan block to the report containing new findings, resolved findings, cost change, and per-team regressions. The same delta drives the SaaS dashboard trend timeline and the executive report's sprint-over-sprint progress section.",
      },
      {
        q: "Are Slack and Jira alerts available for critical findings?",
        a: "Yes, on Enterprise. Configure the Slack webhook and Jira project from the dashboard's Integrations page; on every --upload, the API parses the SARIF, applies the configured minimum-severity threshold, posts a digest to Slack, and auto-creates Jira tickets routed by CODEOWNERS team. Both integrations expose a per-tenant min_severity knob to keep operational channels free of low-severity noise.",
      },
      {
        q: "What does the SaaS dashboard provide?",
        a: "A team leaderboard ranked by estimated monthly cost contribution, a trend chart of findings and cost over time, the full findings table with per-finding evidence and remediation guidance, scan history, integrations (Slack, Jira), the policy editor, and the credits or subscription view. The dashboard renders the SARIF uploaded via --upload, so local CLI output and dashboard output are guaranteed to match.",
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
        a: "Pay-as-you-Go bills one credit per scan at $50 per credit. Credit bundles are available at 1/$50, 5/$200, 10/$400, 25/$800, and 50/$1,600 (volume discounts of 20% to 36% off the $50 base); credits never expire. Each scan reserves a credit before execution and finalises it after the report is produced. If the credits API is unreachable the scan is blocked and zero credits are charged, ensuring billing integrity even under network failure.",
      },
      {
        q: "What is the difference between Pay-as-you-Go and Enterprise?",
        a: "Both tiers receive the same scanning engines: every Semgrep rule, every DFA engine, every SSA analyser. Both can also --upload results to the SaaS dashboard and use --baseline suppression — Pay-as-you-Go consumes one credit per upload, while Enterprise uploads are unlimited. Enterprise adds unlimited scans, the 30-day offline JWT (with 7-day grace), the CI/CD automation flag set (--staged, --pr-comment-file, the GitHub Action, JUnit XML), Jira and Slack alerting, live API pricing for the FinOps calculator, priority support, and a written SLA.",
      },
      {
        q: "Do credits expire?",
        a: "No. Bundles are purchased once and used at any time. There is no monthly commitment and no auto-renewal — billing is strictly usage-based.",
      },
      {
        q: "What counts as a single scan?",
        a: "One CLI invocation. A metricguard scan . run against a 200-module monorepo with millions of lines consumes one credit. Billing is per run, not per file or per module.",
      },
      {
        q: "Can I upgrade from Pay-as-you-Go to Enterprise?",
        a: "Yes. The upgrade is a self-service action from the dashboard at $999 per month and is effective immediately. Unused credits remain on the organisation's wallet and can still be used after the upgrade — typically as a fallback for ad-hoc scans outside the Enterprise CI flow.",
      },
      {
        q: "How are the cost estimates calculated?",
        a: "Each finding carries an EconomicImpact block with an estimated monthly cost based on real platform pricing — Datadog custom-metrics tiering, CloudWatch detailed-monitoring rates, Prometheus storage cost per active series, GCP Monitoring SKU pricing. The calculator multiplies an estimated cardinality (10K / 100K / 1M, derived from the taint source) by the per-series cost on each platform. Enterprise customers can wire live API pricing so the numbers reflect their actual contract terms rather than list prices.",
      },
      {
        q: "Can MetricGuard pull live cardinality from Datadog?",
        a: "Yes — Enterprise tier with explicit opt-in. Five platforms ship live integration: Datadog Metrics API v2, Prometheus federation /api/v1/query, AWS CloudWatch ListMetrics + Cost Explorer, GCP Cloud Monitoring timeSeries.list, and Azure Monitor metrics REST. Each vendor requires both the Enterprise license and an explicit MG_<VENDOR>_ENABLED=1 env var. On the Datadog example: set MG_DD_ENABLED=1 plus MG_DD_API_KEY and MG_DD_APP_KEY (and MG_DD_SITE for non-default datacenters); MetricGuard's CLI calls the Datadog Metrics API v2 /all-tags endpoint per finding to read live tag cardinality, replacing the static archetype heuristic. The negotiated EDP $/series rate is a separate MG_DD_EDP_RATE since Datadog's Billing API does not expose contract terms. Cardinality lookups are cached per scan, on rate-limit or auth failure the scan falls back to static heuristics gracefully, and credentials are masked from every error log via the MaskingFilter that already redacts license keys and Stripe identifiers.",
      },
      {
        q: "How does live API pricing work?",
        a: "Three of the five live providers expose pricing legs. Datadog uses a customer-supplied EDP $/series rate via MG_DD_EDP_RATE (Datadog's Billing API does not expose negotiated contract terms). AWS Cost Explorer derives $/series from last-30-day UnblendedCost divided by cached cardinality, gated separately behind MG_AWS_COST_EXPLORER_ENABLED=1 because each query is metered at $0.01 on the customer's AWS bill. Azure Monitor uses MG_AZ_RATE as a negotiated rate override in v1 (the Cost Management API integration is deferred to v2). Prometheus and GCP Cloud Monitoring ship cardinality-only — Prometheus has no native pricing API and GCP Cloud Billing does not expose per-customer rates, so both fall through to the static published-rate fallback and surface pricing_source=\"live_provider_no_data\" honestly. When any pricing leg returns no data the calculator falls back to the static heuristic; the scan never crashes.",
      },
      {
        q: "Which platforms does live integration support?",
        a: "Five: Datadog, Prometheus, AWS CloudWatch, GCP Cloud Monitoring, and Azure Monitor. These are the only platforms where the per-finding cardinality and pricing values come from a live API. The other 31 platforms in the supported list ship as static SDK-call detection — Semgrep + DFA + SSA still find unbounded labels and bind them to the static archetype-cardinality heuristic, but the cardinality is an estimate rather than a vendor-confirmed live count. Live integration is opt-in: an Enterprise customer who never sets any MG_<VENDOR>_ENABLED env var sees the same static-heuristic posture as a default Pay-as-you-Go scan, with no outbound calls to telemetry vendors.",
      },
      {
        q: "What permissions does MetricGuard need on AWS / GCP / Azure?",
        a: "Minimum read-only roles per platform. AWS: the IAM principal supplied via AWS_ACCESS_KEY_ID needs cloudwatch:ListMetrics for cardinality; enabling MG_AWS_COST_EXPLORER_ENABLED also requires ce:GetCostAndUsage. The AWS Managed Policy CloudWatchReadOnlyAccess covers both, but a tighter inline policy with just those two actions is recommended. GCP: the service account in GOOGLE_APPLICATION_CREDENTIALS needs roles/monitoring.viewer on the project. Azure: the Service Principal needs the built-in Monitoring Reader role on the target resource scope (the resource pointed at by MG_AZ_RESOURCE_URI). All three providers are read-only — MetricGuard never writes, creates, modifies, or deletes any resource. Credentials are read from environment variables (GCP is the one exception: the env var points at a JSON file path, the secret material lives in the file). Service-account private keys and Azure client secrets are masked from every error log.",
      },
      {
        q: "What is the fix_priority_score?",
        a: "A single number per finding combining estimated cost, blast radius, and remediation effort. The executive report uses it to build the Quick Wins section (high impact, low effort) and the Sprint Plan (effort buckets with cluster grouping, so a wave of similar fixes lands in a single PR). It is the field engineering teams use to decide what to fix this sprint and what to defer.",
      },
      {
        q: "Is an Enterprise trial available?",
        a: "Yes. Selecting Start Enterprise Trial during sign-up provisions a 14-day Enterprise JWT and full access to the SaaS dashboard, with no payment method required up front. After day 14 the organisation reverts to Pay-as-you-Go (credits-based) unless checkout is completed.",
      },
    ],
  },
  {
    id: "privacy",
    title: "Privacy, security & licensing",
    description:
      "Data handling, offline operation, licence lifecycle, audit evidence, and operational SLAs.",
    entries: [
      {
        q: "Can MetricGuard run offline or in an air-gapped environment?",
        a: "Yes, on the Enterprise plan, with two documented network touch-points. Activation: the licence key is exchanged once for a 30-day signed JWT via metricguard activate; on a true air-gap host this is performed on any connected machine and ~/.metricguard/license.jwt is copied across. Renewal: when the JWT expires, the CLI attempts one HTTPS call to /api/v1/license/refresh on the next scan; setting MG_LICENSE_OFFLINE=1 suppresses that call entirely (the cached JWT is honoured up to the 7-day grace period, then the CLI degrades to the unlicensed tier until re-activation). Between activation and renewal the CLI runs with zero outbound network — full DFA and SSA analysis, all 22 languages, every output format. The Pay-as-you-Go tier reserves and finalises one credit per scan over the credits API and is not air-gap compatible.",
      },
      {
        q: "Does MetricGuard transmit source code?",
        a: "No. Source code is analysed locally and never leaves the machine performing the scan. The CLI makes outbound HTTPS calls only for license lifecycle and credits accounting: POST /api/v1/license/activate (once at metricguard activate), POST /api/v1/license/refresh (on JWT expiry, suppressible with MG_LICENSE_OFFLINE=1), and POST /api/v1/credits/reserve + /api/v1/credits/complete (Pay-as-you-Go tier only — the reserve body is an empty JSON object, complete carries a single reservation_id; neither carries repository names or findings). --upload is the only feature that transmits findings to the SaaS dashboard: the payload is a SARIF report plus the auto-detected git origin URL, commit SHA, branch name, and the runner hostname. Each of those metadata fields has a documented opt-out (--no-git-metadata / MG_UPLOAD_REDACT_REPO=1 and MG_SCAN_HOST_REDACT=1), and --upload itself is strictly opt-in.",
      },
      {
        q: "What happens when the licence expires?",
        a: "Enterprise JWTs are valid for 30 days. After expiry, the CLI continues to scan for an additional 7-day grace period, so a brief network outage or a delayed renewal cannot block CI pipelines. After day 37 the CLI prompts for a refreshed licence; scanning is paused until renewal completes.",
      },
      {
        q: "Which output formats are supported?",
        a: "Table (default, human-readable), JSON (machine-readable, used by dashboards and post-processing pipelines), SARIF 2.1.0 (GitHub Code Scanning, Microsoft Defender, etc.), and JUnit XML (Jenkins, GitLab, Azure DevOps). The format is selected with --format and the destination with --output.",
      },
      {
        q: "What is a SARIF file and why does it matter?",
        a: "SARIF (Static Analysis Results Interchange Format) is the OASIS-standard JSON schema GitHub Code Scanning uses to render security findings as inline PR annotations. Running metricguard scan . --format sarif --output mg.sarif and uploading via github/codeql-action/upload-sarif causes each finding to appear in the PR with a one-click rule explanation, severity, and remediation suggestion.",
      },
      {
        q: "Can MetricGuard generate SOC 2 or ISO 27001 evidence?",
        a: "MetricGuard generates the artifact you can file. Passing --evidence audit.md produces a timestamped self-attestation document containing scan metadata, the policy file's SHA-256 hash, the full finding inventory, and a report integrity hash — designed to land in the SOC 2 Type II / ISO 27001 audit folder as control evidence for change-management and continuous-monitoring controls. The artifact is not itself an auditor's report: final SOC 2 or ISO 27001 attestation requires an independent third-party auditor to review the evidence alongside the rest of the organisation's control population. MetricGuard the company is not itself SOC 2 or ISO 27001 certified.",
      },
      {
        q: "How should I report a false positive?",
        a: "Three steps. First, unblock CI with an inline # metricguard:ignore. Second, for enum or schema fields, add the ORM schema or extend the bounded-name list in metricguard.yml. Third, file a GitHub issue with the code snippet and rule ID. Precision audits run monthly; verified false-positive reports are addressed in the next release.",
      },
      {
        q: "Can findings be routed to specific teams?",
        a: "Yes. The scanner parses CODEOWNERS and attaches an owner field to every finding. Combined with the executive report, this produces a per-team leaderboard of estimated cost contribution and a Sprint Plan grouped by owner — suitable for both engineering routing and platform/FinOps reporting upward.",
      },
      {
        q: "What is logged, and is sensitive data redacted?",
        a: "All slog output passes through a MaskingHandler that redacts licence keys, Stripe identifiers, webhook secrets, and JWTs via regex before reaching stdout, stderr, or any log destination. Explicit SafePrefix() guards at known sensitive call sites provide defence in depth. The CLI defaults to ERROR-level logging; per-engine warnings are emitted into the JSON report's ssa_engines.<engine>.errors[] block rather than to stderr, so CI output remains clean unless --verbose is set.",
      },
      {
        q: "What is the Enterprise support SLA?",
        a: "Priority support with a one-business-day first-response SLA and a private Slack Connect channel for live triage. The engineering team additionally commits to a 30-day SLA on rule fixes: a verified precision regression reported via the support channel lands in the next release.",
      },
      {
        q: "What outbound network calls does the CLI make?",
        a: "By default, five HTTPS endpoints on the configured api_url (default https://api.metricguard.io; overridable per scan with --api-url or the METRICGUARD_API_URL env var). License lifecycle: POST /api/v1/license/activate (once per metricguard activate) and POST /api/v1/license/refresh (on JWT expiry, suppressible with MG_LICENSE_OFFLINE=1). Credits accounting (Pay-as-you-Go only): POST /api/v1/credits/reserve at scan start and POST /api/v1/credits/complete at scan end. Findings upload (opt-in): POST /api/v1/sarif/upload only when --upload is passed. Every request transports the license key in the X-License-Key header; non-HTTPS URLs are refused at the CLI layer and again as defense-in-depth inside each helper. Live API providers (Enterprise opt-in) add per-vendor calls only when MG_<VENDOR>_ENABLED=1: MG_DD_ENABLED routes per-finding cardinality lookups to https://api.{site}/api/v2/metrics/{name}/all-tags on the customer's Datadog datacenter; MG_PROM_ENABLED queries the customer's Prometheus federation endpoint; MG_AWS_ENABLED calls CloudWatch ListMetrics and optionally Cost Explorer GetCostAndUsage (the latter metered at $0.01/query on the customer's AWS bill, gated separately by MG_AWS_COST_EXPLORER_ENABLED); MG_GCP_ENABLED calls GCP Cloud Monitoring timeSeries.list with a JWT-bearer token exchange to oauth2.googleapis.com; MG_AZ_ENABLED calls Azure Monitor metrics REST with a Service Principal client-credentials exchange to login.microsoftonline.com. By default these providers are off, so an Enterprise customer who never sets the env vars sees the same five-endpoint surface as everyone else. There is no telemetry, no version-pinging, no install ping, and no error reporting. Embedded Semgrep is invoked with --metrics=off --disable-version-check plus the SEMGREP_SEND_METRICS=off and SEMGREP_ENABLE_VERSION_CHECK=0 environment variables; its own r2c telemetry is fully suppressed. Connection timeouts honour MG_HTTP_TIMEOUT for environments behind slow corporate proxies.",
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// AUDIENCE_AWARE_FAQ — Spec 3 §6.4 / §6.5 / §6.6
// Three blocks (shared / developer / manager). Both audience blocks render
// in the SSR'd HTML; the inactive block is visibility:hidden;height:0 per
// Spec §6.2 SEO discipline (NEVER display:none).
// Entry copy is the spec text verbatim. Do not rewrite without updating the
// spec — this content has been reviewed and signed off.
// ---------------------------------------------------------------------------

export type FaqAudience = 'shared' | 'developer' | 'manager';

export type FaqAudienceEntry = FaqEntry & { id: string };

export type FaqSubGroup = {
  id: string;
  title: string;
  entries: FaqAudienceEntry[];
};

export type FaqAudienceBlock = {
  audience: FaqAudience;
  /** Eyebrow label rendered above the block ("You're viewing: …"). */
  label: string;
  groups: FaqSubGroup[];
};

export const AUDIENCE_AWARE_FAQ: Record<FaqAudience, FaqAudienceBlock> = {
  shared: {
    audience: 'shared',
    label: 'Start here — for everyone',
    groups: [
      {
        id: 'shared-basics',
        title: 'Start here — for everyone',
        entries: [
          { id: 'what-is-cardinality-explosion', q: 'What is a cardinality explosion (and why is it called "Denial of Wallet")?', a: 'A metric label bound to an unbounded runtime value (user_id, UUID, IP) creates a separate time series per unique value. Vendors bill by active cardinality, so the failure mode looks like a denial-of-service except the exhausted resource is your monitoring budget. Typical incident: Prometheus OOMs plus a 5–6 figure overage invoice.' },
          { id: 'what-does-metricguard-do', q: 'What does MetricGuard actually do, in one paragraph?', a: 'Static-analysis scanner across 22 languages and 36 observability platforms that finds unbounded values bound to metric labels in source code, before they reach production. Every finding carries a $/mo estimate and a CODEOWNERS-routed owner, emitted as SARIF/JUnit/JSON for CI gates.' },
          { id: 'languages-and-platforms', q: 'Which languages and platforms are covered?', a: '22 languages: Go, Python, TypeScript/JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, JSON. 36 observability platforms across cloud-native monitoring, TSDBs, APM/vendor, instrumentation libraries, agents, and product-analytics tools.' },
          { id: 'is-open-source', q: 'Is MetricGuard open source?', a: 'No. Distributed as a licensed Python package + bundled Go/C#/Java SSA binaries, gated by Ed25519-signed JWT licenses. Examples, integration docs, the GitHub Action, and the marketing site are public; engines and rule packs are proprietary.' },
          { id: 'vs-semgrep-sonarqube-linter', q: 'How is this different from Semgrep, SonarQube, or a generic linter?', a: `Semgrep alone matches syntax patterns and has high false-positive rates without proof of boundedness. SonarQube is generalist code-quality. Linters are style + surface correctness. MetricGuard is purpose-built for metric cardinality: Semgrep is layer 1 of 5; DFA + SSA prove every candidate. Synthetic-corpus precision ${SHARED_TRUST_NUMBERS.precisionPercent} vs typical 30–40% for single-layer pattern matching.` },
        ],
      },
    ],
  },
  developer: {
    audience: 'developer',
    label: "You're viewing: developer",
    groups: [
      {
        id: 'dev-coverage-precision', title: 'Coverage & precision',
        entries: [
          { id: 'ssa-vs-dfa', q: "What languages and engines does the SSA layer cover, and how does it differ from DFA?", a: 'Five SSA engines (Go via go/ssa, TypeScript via Compiler API, C# via Roslyn, Java via Eclipse JDT, Python in-process AST) run inter-procedural taint to catch cross-module metric wrappers. DFA runs across all 22 languages but is single-file backward tracing for false-positive suppression. SSA findings carry a higher trust bar than DFA-only.' },
          { id: 'fp-rate-on-real-code', q: "What's the false-positive rate on real code, and how do you keep it down?", a: `Last fully source-verified audit (R915, 256 OSS repos) measured 70.94% precision / 84.34% recall on real code; synthetic trap corpus measures ${SHARED_TRUST_NUMBERS.precisionPercent} / 96.53%. Precision-protection rule: any global precision drop is rolled back. Per-language scorecards and the audit ledger are public.` },
          { id: 'wrapper-call-detection', q: 'How are cross-module wrapper calls detected without a full SSA build?', a: 'Two mechanisms: the five SSA engines build inter-procedural call graphs and trace taint across boundaries automatically; for cases where SSA is unavailable, MG-WRAPPER-CALL fires on any function call whose name contains a metric keyword AND whose arguments include a tainted variable. Plus you can register internal wrappers in metricguard.yml.' },
        ],
      },
      {
        id: 'dev-integration-ci', title: 'Integration & CI',
        entries: [
          { id: 'gha-pr-gate', q: 'How do I integrate MetricGuard into a GitHub Actions pull-request gate?', a: "Use the official metricguard-action with --format sarif --pr-comment-file pr.md, then upload via github/codeql-action/upload-sarif. PR comments + inline annotations + soft-block on --fail-on high. Copy-paste workflow lives in /docs." },
          { id: 'changed-files-monorepo', q: 'How does the scanner handle changed-files-only mode in monorepos?', a: '--diff <BASE_REF> for PR mode scans only files changed against the ref; --staged for pre-commit hooks scans only git-staged files. ProcessPoolExecutor for true CPU parallelism, --workers auto-tunes from cores + memory. Tested on monorepos up to ~10K files in 60s on a 10-core machine.' },
          { id: 'output-formats', q: 'Which output formats can I pipe into my existing tooling?', a: 'Table (human), JSON (machine), SARIF 2.1.0 (GitHub Code Scanning, MS Defender), JUnit XML (Jenkins, GitLab, Azure DevOps). --format selects, --output writes to file. SARIF is the canonical machine format and renders inline PR annotations on GitHub.' },
        ],
      },
      {
        id: 'dev-suppressions-customization', title: 'Suppressions & customization',
        entries: [
          { id: 'suppress-finding', q: 'How do I suppress a finding without disabling the whole rule?', a: 'Three levels of granularity: inline (# metricguard:ignore or # noqa: MG-PY-001), baseline snapshot (--create-baseline then --baseline on every run, fail only on new issues), and policy-level severity gates in metricguard-policy.yml. Suppressions are visible in SARIF as suppressions[].kind="external".' },
          { id: 'register-internal-wrapper', q: "Can I register my company's internal metric wrapper library as a sink?", a: 'Yes. Add go.extra_sink_packages / csharp.extra_sink_namespaces / java.extra_sink_packages in metricguard.yml, or use the analogous --extra-sink-packages / --extra-sink-namespaces CLI flags. The SSA engines re-load the call graph and treat your wrapper as a first-class metric sink.' },
          { id: 'plug-in-rule-pack', q: 'How do I plug in my own rule pack, or contribute one upstream?', a: "Custom rule packs are an Enterprise feature — drop .yml files under rules/custom/, they're loaded alongside the shipped 2,063 MG-* rules. Upstream contribution is via PRs to the rule repo with reproducible Trap fixtures. Engine code is closed-source; rule packs are not." },
          { id: 'mg-prefix-meaning', q: 'What does each MG-* rule-ID prefix mean?', a: 'Layer-encoded: MG-{LANG}-* are Semgrep rules, MG-{LANG}-DFA-* are DFA findings, MG-{LANG}-SSA-* are SSA-validated findings, MG-YAML-* / MG-JSON-EMF-* are infra scanners, MG-AWS-PY-* / MG-GCP-PY-* / MG-AZR-PY-* are cloud SDK proactive scanners, MG-WRAPPER-CALL is the cross-module wrapper heuristic. Run metricguard rules explain <ID> for details.' },
        ],
      },
      {
        id: 'dev-airgap-licensing', title: 'Air-gap & licensing',
        entries: [
          { id: 'air-gap-network-surface', q: "Can I run it offline / air-gapped — and what's the network surface?", a: 'Yes (Enterprise). Two network touchpoints: license activate (once) and license refresh (every 30 days, suppressible with MG_LICENSE_OFFLINE=1, then 7-day grace before downgrade). Between those, zero outbound. Source code never leaves the machine. --upload to SaaS is strictly opt-in.' },
          { id: 'scan-time-footprint', q: "What's the scan time and resource footprint on a large codebase?", a: '~10K files in 60s on a 10-core machine. Per-file Semgrep timeout 60s, TS type-check 15s, Go SSA per-module --ssa-timeout 14400s (4h ceiling). Max file size 1 MiB. Worker count auto-tunes from CPU + free memory; override with --workers.' },
        ],
      },
    ],
  },
  manager: {
    audience: 'manager',
    label: "You're viewing: manager",
    groups: [
      {
        id: 'mgr-roi-pricing', title: 'ROI & pricing',
        entries: [
          { id: 'cost-vs-dd-overage', q: 'What does MetricGuard cost, and how does pricing compare to a Datadog overage invoice?', a: 'PAYG is $50/credit (one credit = one scan; volume bundles down to $32/scan). Enterprise is $999/mo, unlimited scans. A single cardinality-explosion incident on Datadog routinely costs $10K–$200K in overages — one prevented incident pays for years of Enterprise.' },
          { id: 'roi-calculation', q: 'What ROI should I expect, and how do you calculate it?', a: 'Every finding carries an EconomicImpact block with an estimated $/mo cost based on real platform pricing (Datadog tiering, CloudWatch detailed monitoring, Prometheus storage, GCP SKUs). Executive report aggregates total estimated $/mo at risk. Enterprise can wire live API pricing for contract-accurate numbers.' },
          { id: 'trial-evaluation', q: 'Is there a trial, and how do I evaluate it before committing budget?', a: '14-day Enterprise trial, no payment method required up front, full SaaS dashboard + all integrations. After day 14 the org reverts to PAYG unless checkout is completed. Most teams reach a go/no-go decision within the first 3 days using the executive report.' },
        ],
      },
      {
        id: 'mgr-security-compliance', title: 'Security & compliance',
        entries: [
          { id: 'soc2-iso-evidence', q: 'Is there a SOC 2 or ISO 27001 evidence artifact we can hand to our auditor?', a: 'Yes — --evidence audit.md produces a timestamped self-attestation with scan metadata, policy SHA-256, full finding inventory, and report integrity hash. Designed to land in your audit folder as control evidence for change-management and continuous-monitoring controls. (MetricGuard the company is not itself SOC 2 certified — clarified in the answer.)' },
          { id: 'source-code-egress', q: 'Does MetricGuard send our source code anywhere?', a: 'No. Source is analyzed locally and never leaves the machine. Outbound calls are limited to license activate/refresh and (PAYG only) credit reserve/complete — none carry repo content. --upload is strictly opt-in and sends only the SARIF report + git metadata (with documented redaction env vars).' },
          { id: 'live-vendor-pricing', q: 'Can it pull live cardinality from our Datadog / CloudWatch / Prometheus contract?', a: 'Yes (Enterprise + explicit opt-in). Five live providers: Datadog, Prometheus, AWS CloudWatch, GCP Monitoring, Azure Monitor. Each gated behind a per-vendor env var. Read-only IAM. When live data is unavailable, the calculator falls back to static heuristics gracefully.' },
        ],
      },
      {
        id: 'mgr-team-rollout-support', title: 'Team rollout & support',
        entries: [
          { id: 'codeowners-routing', q: 'How do findings get routed to the right team without a manual triage process?', a: 'The scanner parses CODEOWNERS and attaches an owner to every finding. Executive report produces a per-team leaderboard of estimated $/mo contribution and a Sprint Plan grouped by owner. Slack + Jira integrations (Enterprise) auto-create tickets with team routing.' },
          { id: 'fifty-engineer-rollout', q: "What's the rollout plan for a 50-engineer org — what does week 1 look like?", a: "Day 1: pip install on one team's CI, --create-baseline to snapshot existing findings (no CI break). Week 1: --baseline diff mode on every PR, only new findings block. Week 2: enable Slack + Jira routing, share executive report at sprint review. Week 4: expand to all teams. Time-to-first-value typically <1 hour." },
          { id: 'enterprise-support-sla', q: 'What support do we get on Enterprise?', a: 'One-business-day first-response SLA, private Slack Connect channel for live triage, 30-day fix SLA on verified precision regressions. Quarterly business reviews for accounts above {N} seats.' },
        ],
      },
      {
        id: 'mgr-risk-adoption', title: 'Risk & adoption',
        entries: [
          { id: 'false-positive-controls', q: "What happens if the scanner is wrong — what's the false-positive control story?", a: 'Three escape hatches (inline ignore, baseline snapshot, policy gates) so a wrong finding never blocks a deploy. Precision audits run monthly with a published ledger; verified false-positive reports land a fix in the next release per the 30-day Enterprise SLA. Default-deny is structurally impossible: CI is soft-blocked, never hard-blocked.' },
          { id: 'who-else-uses', q: 'Who else is using MetricGuard?', a: 'Customers under NDA include {N} platform-engineering teams across SaaS, fintech, and observability tooling vendors (specific logos available under MNDA on request). Public reference customers + case studies in flight for launch; the precision audit ledger is public for technical due diligence.' },
          { id: 'adoption-risk', q: "What's the risk of adoption — what happens if my team doesn't like it after a quarter?", a: "PAYG credits never expire, so unused budget isn't lost. Enterprise is month-to-month (no annual lock-in for the standard tier). Uninstall is pip uninstall metricguard — no agents, no daemons, no residual infrastructure. Findings live in your CI history; nothing depends on our cloud." },
        ],
      },
    ],
  },
};
