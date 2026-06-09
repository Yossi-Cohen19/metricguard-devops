import { SHARED_TRUST_NUMBERS } from "@/lib/marketing/trust-numbers";

export type FaqEntry = {
  q: string;
  a: string;
};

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
          { id: 'cost-vs-dd-overage', q: 'What does MetricGuard cost, and how does pricing compare to a Datadog overage invoice?', a: 'PAYG is $50/credit (one credit = one scan; volume bundles down to $30/scan). Enterprise is $999/mo, unlimited scans. A single cardinality-explosion incident on Datadog routinely costs $10K–$200K in overages — one prevented incident pays for years of Enterprise.' },
          { id: 'roi-calculation', q: 'What ROI should I expect, and how do you calculate it?', a: 'Every finding carries an EconomicImpact block with an estimated $/mo cost based on real platform pricing (Datadog tiering, CloudWatch detailed monitoring, Prometheus storage, GCP SKUs). Executive report aggregates total estimated $/mo at risk. Enterprise can wire live API pricing for contract-accurate numbers.' },
          { id: 'trial-evaluation', q: 'Is there a trial, and how do I evaluate before committing budget?', a: 'There is no public free trial of the scanner. Evaluation paths: (1) buy a few credits, scan two or three repos, read the executive report — credits never expire; (2) qualified teams can email contact@metricguard.io for an Enterprise evaluation arrangement; (3) limited credit coupons are published occasionally for specific campaigns. Public marketing does not include a self-serve 14-day trial.' },
        ],
      },
      {
        id: 'mgr-security-compliance', title: 'Security & compliance',
        entries: [
          { id: 'soc2-iso-evidence', q: 'Is there a SOC 2 or ISO 27001 evidence artifact we can hand to our auditor?', a: 'Yes — --evidence audit.md produces a timestamped self-attestation with scan metadata, policy SHA-256, full finding inventory, and report integrity hash. Designed to land in your audit folder as control evidence for change-management and continuous-monitoring controls. (MetricGuard the company is not itself SOC 2 certified — clarified in the answer.)' },
          { id: 'source-code-egress', q: 'Does MetricGuard send our source code anywhere?', a: 'No. Source is analyzed locally and never leaves the machine. Outbound calls are limited to license activate/refresh and (PAYG only) credit reserve/complete — none carry repo content. --upload is strictly opt-in and sends only the SARIF report + git metadata (with documented redaction env vars).' },
          { id: 'live-vendor-pricing', q: 'Can it pull live cardinality from our Datadog / CloudWatch / Prometheus / Mimir / Tempo / SigNoz contract?', a: 'Yes (Enterprise + explicit opt-in). Nine live providers: Datadog, Prometheus, AWS CloudWatch, GCP Monitoring, Azure Monitor (Wave-2) plus Grafana Mimir, Grafana Tempo, SigNoz, and an OpenTelemetry router that dispatches platform=otel findings to any of the four downstream backends (Wave-2.5). Each gated behind a per-vendor `MG_<VENDOR>_ENABLED=1` env var. Read-only IAM. When live data is unavailable, the calculator falls back to static heuristics gracefully.' },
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
