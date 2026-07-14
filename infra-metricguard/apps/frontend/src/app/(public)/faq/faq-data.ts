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
//
// Copy was revised 2026-06-17 for enterprise quality (current-vs-source,
// decision-useful, concise). Headline numbers come from SHARED_TRUST_NUMBERS
// (single source of truth) — never hard-code platform/rule/precision counts
// here. Entry ids and counts (6 shared / 12 developer / 13 manager = 31) are
// load-bearing: faq-data.test.ts pins the counts and json-ld.ts emits all 31,
// so rewrite copy in place rather than adding/removing entries.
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
          { id: 'what-does-metricguard-do', q: 'What does MetricGuard actually do, in one paragraph?', a: `Static-analysis scanner across ${SHARED_TRUST_NUMBERS.languages} languages and ${SHARED_TRUST_NUMBERS.platforms} observability platforms that finds unbounded values bound to metric labels in source code, before they reach production. Every finding carries a $/mo cost estimate and a CODEOWNERS-routed owner, emitted as SARIF/JUnit/JSON for CI gates.` },
          { id: 'languages-and-platforms', q: 'Which languages and platforms are covered?', a: `${SHARED_TRUST_NUMBERS.languages} languages: Go, Python, TypeScript/JavaScript, Java, C#, Rust, Kotlin, Scala, Ruby, PHP, C++, Elixir, Lua, Swift, Dart, Shell, HCL, Groovy, SQL, YAML, JSON. ${SHARED_TRUST_NUMBERS.platforms} observability platforms spanning cloud-native monitoring, time-series databases, APM and vendor backends, instrumentation libraries, agents, and product-analytics tools.` },
          { id: 'ci-scan-time', q: 'How long does a CI scan take?', a: 'On measured M4 reference runs, warm-cache one-file diffs were 26.7s for Go on Mimir, 4.2s for Java on Zipkin, 4.2s for C# on prometheus-net, and 4.2s for TypeScript on jaeger-ui; standard hosted CI can run roughly 2-4x slower depending on CPU and cache restore time. The first run for a new cache key is slower because dependency caches and MetricGuard SSA prescan data are built once, then restored from your CI provider cache storage rather than committed to git. See /docs#performance for cache snippets, measured cache sizes, and when to use self-hosted runners for large monorepos.' },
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
          { id: 'ssa-vs-dfa', q: "What languages and engines does the SSA layer cover, and how does it differ from DFA?", a: `Five SSA engines (Go, TypeScript, C#, Java, Python) build inter-procedural call graphs to trace tainted values across module boundaries — catching metric wrappers that single-file analysis misses. DFA runs across all ${SHARED_TRUST_NUMBERS.languages} languages as a flow-sensitive, single-file pass focused on suppressing false positives. SSA-validated findings carry a higher trust bar than DFA-only ones.` },
          { id: 'fp-rate-on-real-code', q: "What's the false-positive rate on real code, and how do you keep it down?", a: `On the synthetic trap corpus, precision measures ${SHARED_TRUST_NUMBERS.precisionPercent} — versus roughly 30–40% for single-layer pattern matching. We hold it there with a hard precision-protection rule (any global precision regression is rolled back before release) and three suppression controls you can tune (inline, baseline, policy). Per-language scorecards and the audit ledger are published for due diligence.` },
          { id: 'wrapper-call-detection', q: 'How are cross-module wrapper calls detected without a full SSA build?', a: "Two mechanisms. Where SSA runs, the engines trace taint across call boundaries automatically. Where it doesn't, the MG-WRAPPER-CALL heuristic fires on any call whose name contains a metric keyword and whose arguments include a tainted variable. You can also register your own wrapper libraries as first-class sinks in metricguard.yml." },
        ],
      },
      {
        id: 'dev-integration-ci', title: 'Integration & CI',
        entries: [
          { id: 'gha-pr-gate', q: 'How do I integrate MetricGuard into a GitHub Actions pull-request gate?', a: "Use the official metricguard-action with --format sarif --pr-comment-file pr.md, then upload via github/codeql-action/upload-sarif. PR comments + inline annotations + soft-block on --fail-on high. Copy-paste workflow lives in /docs." },
          { id: 'changed-files-monorepo', q: 'How does the scanner handle changed-files-only mode in monorepos?', a: '--diff <BASE_REF> for PR mode scans only files changed against the ref; --staged for pre-commit hooks scans only git-staged files. ProcessPoolExecutor for true CPU parallelism, --workers auto-tunes from cores + memory. Tested on monorepos up to ~10K files in 60s on a 10-core machine.' },
          { id: 'output-formats', q: 'Which output formats can I pipe into my existing tooling?', a: 'Three machine formats: JSON (default), SARIF 2.1.0 (GitHub Code Scanning, MS Defender), and JUnit XML (Jenkins, GitLab, Azure DevOps). --format selects, --output writes to a file. SARIF is the canonical format and renders inline PR annotations on GitHub. A human-readable Scan Complete summary also prints to the console on every run.' },
        ],
      },
      {
        id: 'dev-suppressions-customization', title: 'Suppressions & customization',
        entries: [
          { id: 'suppress-finding', q: 'How do I suppress a finding without disabling the whole rule?', a: 'Three levels of granularity: inline (# metricguard:ignore or # noqa: MG-PY-001), baseline snapshot (--create-baseline then --baseline on every run, fail only on new issues), and policy-level severity gates in metricguard-policy.yml. Suppressions are visible in SARIF as suppressions[].kind="external".' },
          { id: 'register-internal-wrapper', q: "Can I register my company's internal metric wrapper library as a sink?", a: 'Yes. Add go.extra_sink_packages / csharp.extra_sink_namespaces / java.extra_sink_packages in metricguard.yml, or use the analogous --extra-sink-packages / --extra-sink-namespaces CLI flags. The SSA engines re-load the call graph and treat your wrapper as a first-class metric sink.' },
          { id: 'plug-in-rule-pack', q: 'How do I plug in my own rule pack, or contribute one upstream?', a: `Custom rule packs are an Enterprise feature — drop .yml files under rules/custom/ and they load alongside the shipped ${SHARED_TRUST_NUMBERS.rulesCount} MG-* rules. Upstream contributions go through PRs to the rule repo with reproducible trap fixtures. Engine code is closed-source; rule packs are not.` },
          { id: 'mg-prefix-meaning', q: 'What does each MG-* rule-ID prefix mean?', a: 'The prefix encodes the detection layer — MG-{LANG}-* (Semgrep), MG-{LANG}-DFA-* (data-flow), MG-{LANG}-SSA-* (SSA-validated), MG-YAML-* / MG-JSON-* (infra config), MG-{CLOUD}-PY-* (cloud SDK), and MG-WRAPPER-CALL (the cross-module wrapper heuristic). You rarely need to memorize them: every finding ships with a reason and a fix. Run metricguard rules explain <ID> for the full spec of any rule.' },
        ],
      },
      {
        id: 'dev-airgap-licensing', title: 'Air-gap & licensing',
        entries: [
          {
            id: 'air-gap-network-surface',
            q: "Can I run it offline / air-gapped — and what's the network surface?",
            a: 'Credits scans require MetricGuard API access to reserve and complete a scan credit, so Credits cannot scan offline. Enterprise can scan with an installed signed license and MG_LICENSE_OFFLINE=1. That flag disables MetricGuard license refresh, revoked-JTI updates, and dashboard-managed LCFL configuration fetches; it is not a process-wide network switch. It does not block explicit uploads, scanner-side locally configured telemetry providers, or dependency/build-tool networking. For a true no-egress deployment, omit uploads, disable external providers (or allow only approved in-network providers), preload dependencies and toolchains, and enforce egress at the firewall, container, or runner.',
          },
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
          { id: 'cost-vs-dd-overage', q: 'What does MetricGuard cost, and how does pricing compare to a Datadog overage invoice?', a: 'PAYG is $25/credit (one credit = one scan; volume bundles down to $15/scan). Enterprise is $750/mo, unlimited scans. A single cardinality-explosion incident on Datadog routinely costs $10K–$200K in overages — one prevented incident pays for years of Enterprise.' },
          { id: 'roi-calculation', q: 'What ROI should I expect, and how do you calculate it?', a: 'Every finding carries an EconomicImpact block with an estimated $/mo cost based on real platform pricing (Datadog tiering, CloudWatch detailed monitoring, Prometheus storage, GCP SKUs). Executive report aggregates total estimated $/mo at risk. Enterprise can wire live API pricing for contract-accurate numbers.' },
          { id: 'trial-evaluation', q: 'Is there a trial, and how do I evaluate before committing budget?', a: 'There is no free tier. The fastest evaluation is pay-as-you-go: buy a few credits, scan a handful of representative repos, and read the executive report and cost estimates — credits never expire, so nothing is wasted if you pause. Teams evaluating Enterprise can email contact@metricguard.io to arrange a proof of concept. The precision audit ledger is public, so you can sanity-check accuracy before spending anything.' },
        ],
      },
      {
        id: 'mgr-security-compliance', title: 'Security & compliance',
        entries: [
          { id: 'soc2-iso-evidence', q: 'Is there a SOC 2 or ISO 27001 evidence artifact we can hand to our auditor?', a: 'Yes — --evidence audit.md produces a timestamped, hash-sealed audit record: scan metadata, the policy file SHA-256, the full finding inventory, and a report integrity hash. Drop it into your audit folder as evidence for change-management and continuous-monitoring controls. To be clear, this is an audit-trail artifact about your scans — MetricGuard the company does not currently hold its own SOC 2 / ISO 27001 certification.' },
          {
            id: 'source-code-egress',
            q: 'Does MetricGuard upload our source code?',
            a: 'Scanning happens in your own CLI or CI environment. MetricGuard never uploads your repository automatically. If you add --upload, MetricGuard sends a compact scan report to your organization\'s dashboard. The report contains what your team needs to review a finding, including file paths, relevant code snippets, evidence, remediation context, and scan details. It can also include the repository URL, commit, and branch so the dashboard can connect the report to the right revision. Use --no-git-metadata or MG_UPLOAD_REDACT_REPO=1 if you do not want to send the repository URL, commit, or branch. Use MG_SCAN_HOST_REDACT=1 to record the host as redacted when MetricGuard creates the report. These settings do not remove file paths, code snippets, or evidence from the report itself. The standalone metricguard upload command sends the report file you choose. Review that file before uploading it, especially if another tool created it. License and Credits requests do not include report content.',
          },
          {
            id: 'hosted-data-privacy-requests',
            q: 'How do I access, export, correct, or delete our hosted data?',
            a: 'An authorized organization administrator can email support@metricguard.io to request access, correction, export, early report deletion, or organization deletion. We verify the requester, confirm the scope, create a support ticket and audit trail, and keep destructive actions behind our approval process. Hosted reports are normally retained for 90 days. Some payment, accounting, fraud, abuse, security, administrative audit, legal, or dispute records may need to remain, and backup copies age out under the applicable backup schedule. Do not email license keys, provider credentials, reports, or confidential source code.',
          },
          { id: 'live-vendor-pricing', q: 'Can it pull live cardinality from our Datadog / CloudWatch / Prometheus / Mimir / Tempo / SigNoz contract?', a: 'Yes, with Enterprise and explicit opt-in. MetricGuard can query Prometheus, Datadog, AWS CloudWatch, GCP Cloud Monitoring, Azure Monitor, Grafana Mimir, Grafana Tempo, and SigNoz. For OpenTelemetry findings, choose Prometheus, Mimir, Tempo, or SigNoz as the downstream backend. OpenTelemetry is a routing choice, not a separate query service. Each provider stays off until you enable it locally with its complete MG_<VENDOR>_* configuration or save and enable a dashboard-managed configuration. MetricGuard only makes read requests. Give it credentials that can access only the metrics or traces it needs. MetricGuard cannot reduce permissions already attached to credentials you provide. If live data is unavailable, the scan completes with its static classification and records the LCFL status for review.' },
        ],
      },
      {
        id: 'mgr-team-rollout-support', title: 'Team rollout & support',
        entries: [
          { id: 'codeowners-routing', q: 'How do findings get routed to the right team without a manual triage process?', a: 'The scanner parses CODEOWNERS and attaches an owner to every finding. Executive report produces a per-team leaderboard of estimated $/mo contribution and a Sprint Plan grouped by owner. Slack + Jira integrations (Enterprise) auto-create tickets with team routing.' },
          { id: 'fifty-engineer-rollout', q: "What's the rollout plan for a 50-engineer org — what does week 1 look like?", a: "Start with one team: pip install, run --create-baseline to snapshot existing findings so nothing breaks on day one, then gate PRs on new findings only with --baseline. Add Slack/Jira routing and share the executive report at sprint review, then expand team by team. Install to first finding is typically under an hour." },
          { id: 'enterprise-support-sla', q: 'What support do we get on Enterprise?', a: 'Enterprise includes priority support with a direct triage channel for your team and a committed turnaround on verified precision regressions — confirmed false positives are fixed and shipped in a subsequent release. Specific response and resolution terms are set in your Enterprise agreement.' },
        ],
      },
      {
        id: 'mgr-risk-adoption', title: 'Risk & adoption',
        entries: [
          { id: 'false-positive-controls', q: "What happens if the scanner is wrong — what's the false-positive control story?", a: 'Three controls keep a wrong finding from ever blocking a deploy: inline ignores, a baseline snapshot (fail only on new findings), and policy-level severity gates. CI integration is a soft gate by design — it surfaces and annotates, it never hard-blocks your pipeline. Precision is audited against a public ledger, and verified false positives are fixed in a subsequent release.' },
          { id: 'who-else-uses', q: 'Who else is using MetricGuard?', a: "Early customers are platform-engineering teams across SaaS, fintech, and observability tooling, currently under NDA — reference contacts and logos are available under MNDA on request. For technical due diligence you don't have to take our word for it: the precision audit ledger is public." },
          { id: 'adoption-risk', q: "What's the risk of adoption — what happens if my team doesn't like it after a quarter?", a: "PAYG credits never expire, so unused budget isn't lost. Enterprise is month-to-month (no annual lock-in for the standard tier). Uninstall is pip uninstall metricguard — no agents, no daemons, no residual infrastructure. Findings live in your CI history; nothing depends on our cloud." },
        ],
      },
    ],
  },
};
