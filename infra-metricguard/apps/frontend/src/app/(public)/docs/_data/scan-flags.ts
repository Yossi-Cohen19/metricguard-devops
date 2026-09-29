export type FlagStatus = "stable" | "preview" | "deprecated";

export type FlagSpec = {
  flag: string;
  default?: string;
  help: string;
  enterpriseOnly?: boolean;
  status?: FlagStatus;
  /**
   * Optional in-page anchor (e.g. "#ci-cd") to a recipe section that actually
   * uses this flag. Powers the "↗ See in example" jump link on FlagRow.
   * Spec §7.4 Inc 4 — populated on the 5 highest-traffic flags only.
   */
  exampleHref?: string;
};

export type FlagGroup = {
  id: string;
  title: string;
  description: string;
  flags: FlagSpec[];
};

export const SCAN_FLAG_GROUPS: FlagGroup[] = [
  {
    id: "input-selection",
    title: "Input selection",
    description: "Choose what to scan and which config to load.",
    flags: [
      {
        flag: "paths",
        default: "(required)",
        help:
          "One or more files or directories to scan. Pass . to scan the entire repo.",
      },
      {
        flag: "--config",
        help:
          "Path to a metricguard.yml config file (default: <first_scan_path>/metricguard.yml).",
      },
      {
        flag: "--diff",
        help:
          "Only scan files changed vs. BASE_REF (e.g. origin/main, HEAD~1). Requires a Git worktree; if no Git repository is found, MetricGuard falls back to a full scan with a warning. Mutually exclusive with --staged.",
      },
      {
        flag: "--staged",
        enterpriseOnly: true,
        help:
          "Only scan files currently staged with git add. Enterprise CI/CD feature. Requires a Git worktree; if no Git repository is found, MetricGuard falls back to a full scan with a warning. Mutually exclusive with --diff.",
      },
    ],
  },
  {
    id: "baseline",
    title: "Baseline & scan-over-scan trend",
    description:
      "Compare against historical state to suppress legacy debt and surface new findings only.",
    flags: [
      {
        flag: "--baseline",
        exampleHref: "#suppression",
        help:
          "Path to a baseline JSON created with --create-baseline. Only findings NOT in the baseline are reported. Lets teams suppress pre-existing debt and fail only on new issues.",
      },
      {
        flag: "--create-baseline",
        help:
          "Save current findings to the file specified by --baseline (or metricguard-baseline.json) and exit 0. Use this on the first run against a legacy codebase.",
      },
      {
        flag: "--previous-scan",
        help:
          "Path to a previous MetricGuard report: the JSON report (its .dev.json developer report from the same scan is used when it sits beside it), the .dev.json itself, or the SARIF output. Computes a delta block (new/resolved findings, cost change, regressions) and adds a 'What's New Since Last Scan' section to the executive report. A file that cannot be used is reported on stderr and in the developer report's delta_status. Compare reports of the same format for an exact delta.",
      },
    ],
  },
  {
    id: "outputs",
    title: "Output formats & artifacts",
    description: "Pick a renderer and optionally generate side artifacts.",
    flags: [
      {
        flag: "--format",
        default: "json",
        exampleHref: "#output-formats",
        help: "Output format: json (default), sarif, or junit.",
      },
      {
        flag: "--output",
        help:
          "Write output to FILE instead of stdout. Required when piping --format sarif into CI tools. A file-backed JSON run also writes an executive Markdown sibling with the extension replaced by .md, plus a row-complete .dev.json sibling for support. Each file is replaced atomically, and the set is not a cross-file transaction.",
      },
      {
        flag: "--no-paired-md",
        help:
          "Suppress the executive Markdown sibling normally written alongside a file-backed JSON report. Equivalent env var: MG_NO_PAIRED_MD=1.",
      },
      {
        flag: "--no-dev-json",
        help:
          "Suppress the row-complete .dev.json sibling written alongside a non-upload JSON report. Equivalent env var: MG_NO_DEV_JSON=1. Ignored when --upload is set.",
      },
      {
        flag: "--raw",
        help:
          "Emit the advanced diagnostic JSON envelope for support and audit workflows, including raw findings, engine errors, and SSA diagnostics. Equivalent env var: MG_RAW_JSON=1. No effect on --format sarif or junit.",
      },
      {
        flag: "--pr-comment-file",
        enterpriseOnly: true,
        help:
          "Generate a Markdown PR comment with executive summary, findings table, and advisory remediation guidance. Use with: gh pr comment $PR --body-file <FILE>",
      },
      {
        flag: "--report executive",
        help:
          "Generate a Cardinality Risk Report (Markdown) with risk grade, Quick Wins, Sprint Plan, per-finding TRUE DANGER + NEEDS REVIEW detail, hotspot map, team leaderboard, and engine transparency.",
      },
      {
        flag: "--report-file",
        help:
          "Write the --report output to FILE. If omitted, the report is printed after the main output on stdout; set --output/--report-file to keep JSON/SARIF/JUnit streams separate.",
      },
      {
        flag: "--export-patch",
        help:
          "Export remediation guidance as a human-readable review file (copy/paste only; not a unified diff and not valid for git apply).",
      },
      {
        flag: "--evidence",
        help:
          "Generate a compliance attestation report (Markdown) with timestamps, policy hashes, and a finding inventory for SOC 2 / ISO 27001 audit trails.",
      },
    ],
  },
  {
    id: "ci-gates",
    title: "CI/CD gates",
    description: "Fail builds on severity thresholds or policy violations.",
    flags: [
      {
        flag: "--fail-on",
        exampleHref: "#ci-cd",
        help:
          "Minimum severity that exits 1 when an actionable finding at or above this threshold is found (critical, high, medium, low, info). Overrides the value in metricguard.yml.",
      },
      {
        flag: "--policy",
        exampleHref: "#suppression",
        help:
          "Path to a metricguard-policy.yml with FinOps cost budgets, severity gates, and per-team / per-directory scoped rules. Policy violations exit 1; missing or invalid explicit policy files exit 2.",
      },
    ],
  },
  {
    id: "suppression-controls",
    title: "Suppression hygiene",
    description:
      "Audit how much of the report is being silenced, and by which kind of comment.",
    flags: [
      {
        flag: "--warn-bare-noqa",
        exampleHref: "#suppression",
        help:
          "Print a once-per-scan summary of how many findings were silenced by a bare # noqa comment that carries no rule IDs. The scan still succeeds; the recommended fix is to migrate each site to # noqa: MG-<rule-id>.",
      },
      {
        flag: "--strict-suppress",
        exampleHref: "#suppression",
        help:
          "Reject bare # noqa comments: every suppression must name an explicit MG-<rule-id> or use the engine-namespaced # metricguard:ignore form. The scan exits 2 when a bare comment silences a finding. Implies --warn-bare-noqa.",
      },
      {
        flag: "--customer-policy",
        help:
          "Path to a standalone customer-scoped policy YAML. It overrides the customer_scoped_suppressions section of metricguard.yml for this run. A missing or invalid file exits 2 before scanning starts.",
      },
    ],
  },
  {
    id: "perf",
    title: "Performance & diagnostics",
    description: "Tune parallelism, timeouts, and verbosity.",
    flags: [
      {
        flag: "--workers",
        default: "auto",
        exampleHref: "#performance",
        help:
          "Number of parallel worker processes. Default is auto-tuned: min(CPU cores, (total RAM × 0.75) / 1.5 GB per worker), floor 2. When memory cannot be detected the default falls back to min(CPU cores, 4).",
      },
      {
        flag: "--ssa-prescan-workers",
        default: "0",
        help:
          "Override the automatic thread count for the heavy SSA prescan. The default (0) tiers by available RAM: 2 threads below 32 GB, 3 below 64 GB, and 5 at or above 64 GB.",
      },
      {
        flag: "--ssa-timeout",
        default: "14400",
        help:
          "Per-module timeout in seconds for every heavy SSA analyzer — Go, TypeScript, C#, and Java (default 14400 / 4 hours). Raise it for very large monorepos; small projects can drop to 1800 for fast-fail CI. Values that are too tight can truncate the slower engines.",
      },
      {
        flag: "--debug-schema-registry",
        help:
          "Add a schema_registry block to JSON output with bounded-field registry statistics for the scan root. Diagnostic only; it does not change findings.",
      },
      {
        flag: "--verbose",
        help: "Enable verbose / debug logging. Aliases: -v.",
      },
      {
        flag: "--dry-run",
        help: "Show file discovery, language breakdown, and ETA without scanning.",
      },
    ],
  },
  {
    id: "saas",
    title: "SaaS dashboard integration (Credits or Enterprise)",
    description:
      "Push results to metricguard.io and authenticate the CLI.",
    flags: [
      {
        flag: "--upload",
        status: "preview",
        help:
          "Upload scan results to the MetricGuard dashboard after scanning. Requires a license key via --license-key, MG_LICENSE_KEY, or METRICGUARD_LICENSE_KEY. Upload is independent of --format because MetricGuard builds the dashboard SARIF payload internally. A completed Credits scan uses one credit whether delivery succeeds or fails, and inline upload adds no second charge. Enterprise scans and uploads are unlimited.",
      },
      {
        flag: "--upload-required",
        status: "preview",
        help:
          "Use with --upload when dashboard delivery is mandatory. If delivery fails, the scan exits with code 3. This option does not turn upload on by itself; using it without --upload is a usage error.",
      },
      {
        flag: "--no-git-metadata",
        status: "preview",
        help:
          "Leave the repository URL, commit, and branch out of the upload envelope. Finding paths, snippets, evidence, and remediation context remain in the report.",
      },
      {
        flag: "--license-key",
        help:
          "License key for SaaS upload, policy gating webhooks, and credit-based billing. A signed license JWT must already be cached with `metricguard activate`; CI wrappers may run activation before the scan. Overrides MG_LICENSE_KEY and METRICGUARD_LICENSE_KEY environment variables.",
      },
      {
        flag: "--api-url",
        default: "https://api.metricguard.io",
        help:
          "MetricGuard SaaS API URL. Overrides METRICGUARD_API_URL environment variable.",
      },
    ],
  },
  {
    // Codex round-5 R5-2: previously the --lcfl-* CLI flags appeared
    // only as env-var notes deeper in the page. The docs search index
    // is built from SCAN_FLAG_GROUPS, so the real CLI flags were
    // unsearchable. Surface them here under a dedicated Wave-2 LCFL
    // group alongside their per-vendor env-var equivalents.
    id: "lcfl",
    title: "Live Cardinality Feedback Loop (Enterprise)",
    description:
      "Override or tune the post-classification live-cardinality query against the customer's telemetry vendor.",
    flags: [
      {
        flag: "--lcfl-window",
        default: "7d",
        enterpriseOnly: true,
        help:
          "Observation window for the LCFL pass. Grammar: ^\\d+[smhdwy]$. Equivalent env var: MG_LCFL_WINDOW.",
      },
      {
        flag: "--lcfl-provider",
        default: "auto",
        enterpriseOnly: true,
        help:
          "Force a specific live provider when multiple are enabled. Accepts: auto | prometheus | mimir | datadog | tempo | signoz | cloudwatch | aws | gcp | azure | az | otel | opentelemetry. 'aws' aliases CloudWatch and 'az' aliases Azure Monitor; 'otel' and 'opentelemetry' normalize to 'prometheus' (default OTel→Prom delegation); use MG_OTEL_BACKEND for explicit Mimir/Tempo/SigNoz routing on platform=otel findings. Equivalent env var: MG_LCFL_PROVIDER.",
      },
    ],
  },
];

export type EnvVarSpec = {
  name: string;
  purpose: string;
  /** When set, LogMasking auto-redacts this env value from scan_errors / SARIF / logs. */
  redactionRisk?: "jwt" | "api-key" | "webhook-secret" | "path";
};

export const ENV_VARS: EnvVarSpec[] = [
  {
    name: "MG_LICENSE_KEY",
    purpose:
      "License key for SaaS upload and Enterprise features. Higher priority than METRICGUARD_LICENSE_KEY.",
    redactionRisk: "jwt",
  },
  {
    name: "METRICGUARD_LICENSE_KEY",
    purpose: "Fallback license key for CI/CD systems that already use this name.",
    redactionRisk: "jwt",
  },
  {
    name: "METRICGUARD_API_URL",
    purpose:
      "SaaS API endpoint for --upload and credit reservation. Default: https://api.metricguard.io.",
  },
  {
    name: "MG_HTTP_TIMEOUT",
    purpose:
      "Positive integer seconds used to relax HTTPS call timeouts for license refresh, activation, credits, uploads, and live providers behind slow corporate proxies.",
  },
  {
    name: "MG_LICENSE_OFFLINE",
    purpose:
      "Enterprise only (=1, installed signed license): disables MetricGuard license refresh, revoked-JTI updates, and dashboard-managed LCFL configuration fetches. Credits still require MetricGuard API access to reserve and complete each scan credit. This is not a process-wide network switch and does not block explicit uploads, scanner-side locally configured telemetry providers, or dependency/build-tool networking. For true no-egress, omit uploads, disable external providers (or allow only approved in-network providers), preload dependencies/toolchains, and enforce egress at the firewall, container, or runner.",
  },
  {
    name: "MG_LCFL_FETCH_CONFIG",
    purpose:
      "Set to 0 to skip the dashboard-managed LCFL configuration fetch for a scan. Local provider configuration remains available and can still make network requests when enabled.",
  },
  {
    name: "MG_UPLOAD_REDACT_REPO",
    purpose:
      "Leaves the repository URL, commit, and branch out of the upload envelope. It does not remove file paths, code snippets, or evidence from the report itself.",
  },
  {
    name: "MG_SCAN_HOST_REDACT",
    purpose:
      "Records the report's host as redacted when MetricGuard creates the report. It does not clean an existing report.",
  },
  {
    name: "MG_SCAN_HOST",
    purpose:
      "Sets the host name stored in newly generated reports. Use an opaque name if you need runner attribution without revealing an internal hostname.",
  },
  {
    name: "MG_FORCE_ENTERPRISE",
    purpose:
      "Force-enable Enterprise tier features even without a license. For testing only.",
  },
  {
    name: "METRICGUARD_ALLOW_ABSOLUTE_OUTPUT",
    purpose:
      "Allow --output, --report-file, --evidence, and related artifact paths outside the current working tree.",
  },
  {
    name: "MG_RAW_JSON",
    purpose:
      "Emit the advanced diagnostic JSON envelope for support and audit workflows. Equivalent to --raw for JSON output.",
  },
  {
    name: "MG_SCAN_CACHE",
    purpose:
      "Set to 0 to disable the local ~/.metricguard/scans/ cache for eligible paid-tier scans without --output / --upload / --dry-run.",
  },
  {
    name: "MG_SCHEMA_REGISTRY_NONENUM_BOUNDED",
    purpose:
      "Opt-in flag (=1) for non-enum ORM schema boundedness inference. Default OFF; enum proofs remain enabled.",
  },
  {
    name: "MG_DD_ENABLED",
    purpose: "Per-vendor enable flag (=1) for Datadog Live API integration (Enterprise).",
  },
  {
    name: "MG_DD_API_KEY",
    purpose: "Datadog API key for Live API integration (Enterprise).",
    redactionRisk: "api-key",
  },
  {
    name: "MG_DD_APP_KEY",
    purpose: "Datadog application key for Live API integration (Enterprise).",
    redactionRisk: "api-key",
  },
  {
    name: "MG_DD_SITE",
    purpose:
      "Datadog site selector for Live API integration: datadoghq.com (default), us3.datadoghq.com, us5.datadoghq.com, datadoghq.eu, ap1.datadoghq.com, ap2.datadoghq.com, ddog-gov.com, or us2.ddog-gov.com.",
  },
  {
    name: "MG_DD_EDP_RATE",
    purpose:
      "Optional negotiated Datadog Enterprise Discount Program rate in dollars per custom metric series. When unset, cost modeling uses the published list rate.",
  },
  {
    name: "MG_PROM_ENABLED",
    purpose: "Per-vendor enable flag (=1) for Prometheus Live API integration (Enterprise).",
  },
  {
    name: "MG_PROM_URL",
    purpose: "HTTPS base URL of the Prometheus-compatible endpoint for LCFL queries.",
  },
  {
    name: "MG_PROM_TOKEN",
    purpose: "Bearer token for Prometheus Live API integration (Enterprise).",
    redactionRisk: "api-key",
  },
  {
    name: "MG_PROM_BASIC_AUTH",
    purpose:
      "user:pass Basic auth credential for Prometheus Live API integration. Mutually exclusive with MG_PROM_TOKEN.",
    redactionRisk: "api-key",
  },
  {
    name: "MG_AWS_ENABLED",
    purpose: "Per-vendor enable flag (=1) for AWS CloudWatch Live API integration (Enterprise).",
  },
  {
    name: "AWS_ACCESS_KEY_ID",
    purpose: "AWS access key ID for CloudWatch Live API integration when using env credentials.",
    redactionRisk: "api-key",
  },
  {
    name: "AWS_SECRET_ACCESS_KEY",
    purpose: "AWS secret access key for CloudWatch Live API integration (Enterprise).",
    redactionRisk: "api-key",
  },
  {
    name: "AWS_SESSION_TOKEN",
    purpose: "Optional AWS STS session token for CloudWatch Live API integration.",
    redactionRisk: "api-key",
  },
  {
    name: "MG_AWS_REGION",
    purpose: "AWS region override for CloudWatch Live API integration. Defaults to us-east-1.",
  },
  {
    name: "MG_AWS_COST_EXPLORER_ENABLED",
    purpose:
      "Opt-in flag (=1) for AWS Cost Explorer chargeback. Each Cost Explorer query is metered on the customer's AWS bill.",
  },
  {
    name: "MG_GCP_ENABLED",
    purpose: "Per-vendor enable flag (=1) for GCP Cloud Monitoring Live API integration (Enterprise).",
  },
  {
    name: "MG_GCP_PROJECT_ID",
    purpose:
      "Optional GCP project ID override for Cloud Monitoring Live API integration.",
  },
  {
    name: "GOOGLE_APPLICATION_CREDENTIALS",
    purpose: "Path to GCP service account JSON for GCP Cloud Monitoring Live API integration (Enterprise).",
    redactionRisk: "path",
  },
  {
    name: "MG_AZ_ENABLED",
    purpose: "Per-vendor enable flag (=1) for Azure Monitor Live API integration (Enterprise).",
  },
  {
    name: "AZURE_TENANT_ID",
    purpose: "Azure tenant ID for Azure Monitor Live API integration.",
  },
  {
    name: "AZURE_CLIENT_ID",
    purpose: "Azure client ID for Azure Monitor Live API integration.",
  },
  {
    name: "AZURE_CLIENT_SECRET",
    purpose: "Azure client secret for Azure Monitor Live API integration (Enterprise).",
    redactionRisk: "api-key",
  },
  {
    name: "AZURE_SUBSCRIPTION_ID",
    purpose: "Azure subscription ID for Azure Monitor Live API integration.",
  },
  {
    name: "MG_AZ_RESOURCE_URI",
    purpose: "Full ARM resource URI to read Azure Monitor metrics from.",
  },
  {
    name: "MG_AZ_RATE",
    purpose:
      "Optional negotiated Azure Monitor cost rate used by the static pricing fallback.",
  },
  // ── Wave-2.5 OTel-routed backends ─────────────────────────────────
  {
    name: "MG_OTEL_BACKEND",
    purpose: "For OpenTelemetry findings, select Prometheus, Mimir, Tempo, or SigNoz as the downstream LCFL backend. This chooses the route but does not enable the provider. Supply that provider's complete local configuration, including MG_<VENDOR>_ENABLED=1.",
  },
  {
    name: "MG_MIMIR_TOKEN",
    purpose: "Bearer token for Grafana Mimir LCFL integration (Enterprise).",
    redactionRisk: "api-key",
  },
  {
    name: "MG_MIMIR_TENANT_ID",
    purpose: "X-Scope-OrgID multi-tenant header for Grafana Mimir LCFL integration (Enterprise). May carry PII; masked in error logs.",
    redactionRisk: "api-key",
  },
  {
    name: "MG_TEMPO_TOKEN",
    purpose: "Bearer token for Grafana Tempo TraceQL-Metrics LCFL integration (Enterprise). Mutually exclusive with MG_TEMPO_BASIC_AUTH.",
    redactionRisk: "api-key",
  },
  {
    name: "MG_TEMPO_SPAN_ATTR_GUARD",
    purpose: "Opt-in flag (=1) to enable span-attribute cardinality queries on Tempo. OFF by default so the default OSS output stays byte-identical when disabled (Enterprise).",
  },
  {
    name: "MG_SIGNOZ_API_KEY",
    purpose: "SigNoz API key — sent in the proprietary SIGNOZ-API-KEY header (NOT Authorization: Bearer). v5-only path (Enterprise).",
    redactionRisk: "api-key",
  },
  // ── Codex round-3 R3-7: complete the Wave-2.5 env-var coverage ────
  {
    name: "MG_MIMIR_ENABLED",
    purpose: "Per-vendor enable flag (=1) for the Grafana Mimir LCFL provider (Enterprise). Required alongside MG_OTEL_BACKEND=mimir per the defense-in-depth contract.",
  },
  {
    name: "MG_MIMIR_URL",
    purpose: "HTTPS base URL of the Grafana Mimir endpoint (Enterprise).",
  },
  {
    name: "MG_TEMPO_ENABLED",
    purpose: "Per-vendor enable flag (=1) for the Grafana Tempo LCFL provider (Enterprise). Required alongside MG_OTEL_BACKEND=tempo.",
  },
  {
    name: "MG_TEMPO_URL",
    purpose: "HTTPS base URL of the Grafana Tempo endpoint (Enterprise). Requires Tempo >= v2.0 for TraceQL-Metrics.",
  },
  {
    name: "MG_TEMPO_TENANT_ID",
    purpose: "X-Scope-OrgID multi-tenant header for Grafana Tempo (Enterprise). May carry PII; masked in error logs.",
    redactionRisk: "api-key",
  },
  {
    name: "MG_TEMPO_BASIC_AUTH",
    purpose: "user:pass for Grafana Tempo HTTP Basic auth (Enterprise). Mutually exclusive with MG_TEMPO_TOKEN.",
    redactionRisk: "api-key",
  },
  {
    name: "MG_SIGNOZ_ENABLED",
    purpose: "Per-vendor enable flag (=1) for the SigNoz LCFL provider (Enterprise). Required alongside MG_OTEL_BACKEND=signoz.",
  },
  {
    name: "MG_SIGNOZ_URL",
    purpose: "HTTPS base URL of the SigNoz endpoint (Enterprise). v5-only.",
  },
  {
    name: "MG_LCFL_BOUNDED_THRESHOLD",
    purpose: "Distinct-series count at/below which a finding is OBSERVED_BOUNDED (default 1000). Invalid values silently fall back to the default; the env var is advisory.",
  },
  {
    name: "MG_LCFL_WINDOW",
    purpose: "Observation window for the LCFL pass (default 7d). Grammar: ^\\d+[smhdwy]$. CLI flag equivalent: --lcfl-window.",
  },
  {
    name: "MG_LCFL_PROVIDER",
    purpose: "Force a specific LCFL vendor (auto | prometheus | mimir | datadog | tempo | signoz | cloudwatch | aws | gcp | azure | az | otel | opentelemetry). 'otel' / 'opentelemetry' normalize to 'prometheus' (default OTel→Prom delegation); use MG_OTEL_BACKEND for explicit Mimir/Tempo/SigNoz routing on platform=otel findings. CLI flag equivalent: --lcfl-provider.",
  },
  {
    name: "MG_AWS_INCLUDE_LINKED_ACCOUNTS",
    purpose: "Opt-in flag (=1) for AWS CloudWatch cross-account observability — enables IncludeLinkedAccounts + OwningAccounts on ListMetrics so monitoring-account customers see linked-account metrics.",
  },
  {
    name: "MG_AWS_CREDENTIAL_PROVIDER",
    purpose: "Force a specific AWS credential chain (env | imds | ecs | eks | irsa | auto). Set-but-invalid values fail closed (refuses to silently fall back to auto).",
  },
  {
    name: "MG_GCP_CREDENTIAL_PROVIDER",
    purpose: "Force a specific GCP credential chain (file | adc | wif | metadata | auto). Set-but-invalid values fail closed.",
  },
  {
    name: "MG_AZ_CREDENTIAL_PROVIDER",
    purpose: "Force a specific Azure credential chain (client_secret | federated | imds | auto). Set-but-invalid values fail closed.",
  },
  {
    name: "MG_AZ_METRIC_NAMESPACE",
    purpose: "Optional metricnamespace parameter for Azure Monitor — required to disambiguate when a resource exposes metrics from multiple providers (e.g. Microsoft.Storage/storageAccounts/blobServices).",
  },
  {
    name: "AZURE_FEDERATED_TOKEN_FILE",
    purpose:
      "Path to the projected token file injected by Azure Workload Identity. Present together with AZURE_CLIENT_ID and AZURE_TENANT_ID, it authenticates Azure Monitor without a client secret.",
    redactionRisk: "path",
  },
  {
    name: "MG_GO_SSA_BINARY",
    purpose: "Override the path to the bundled mg-go-ssa binary.",
  },
  {
    name: "MG_TS_SSA_BINARY",
    purpose:
      "Override the path to the bundled mg-ts-taint.js TypeScript analyzer. The packaged analyzer is used when the path is unset or does not resolve to a file.",
  },
  {
    name: "MG_CS_SSA_BINARY",
    purpose: "Override the path to the bundled mg-cs-ssa binary (C#).",
  },
  {
    name: "MG_JAVA_SSA_BINARY",
    purpose: "Override the path to the bundled mg-java-ssa.jar.",
  },
  {
    name: "MG_JAVA_CLASSPATH",
    purpose:
      "Extra classpath entries appended when running the Java SSA engine in project mode. Separate entries with the platform path separator; empty entries are rejected.",
    redactionRisk: "path",
  },
  {
    name: "MG_JAVA_AUTO_RESOLVE_DEPS",
    purpose:
      "Opt-in flag (=1) that lets the Java analyzer resolve third-party bytecode itself by invoking Maven for the project. OFF by default: MetricGuard never runs your build tool unless you ask it to.",
  },
  {
    name: "MG_JAVA_MAVEN_TIMEOUT",
    purpose:
      "Seconds allowed for that Maven dependency resolution before the analyzer gives up and continues with the classpath it already has (default 600).",
  },
  {
    name: "MG_JAVA_CLASSPATH_CACHE",
    purpose:
      "Set to 0 to disable the resolved-classpath cache. Enabled by default with a 7-day entry lifetime so repeat scans skip resolution.",
  },
  {
    name: "MG_JAVA_CLASSPATH_CACHE_DIR",
    purpose:
      "Directory for the resolved-classpath cache. Defaults to ~/.metricguard/java_classpath_cache; point it at a CI cache path to persist it between jobs.",
  },
  {
    name: "MG_JAVA_PARSE_PARALLEL",
    purpose: "Parser threads used by the Java analyzer within a single project (default 4).",
  },
  {
    name: "MG_NO_DEEP_SCAN",
    purpose: "Skip all DFA / SSA engines and run only Semgrep. Legacy override.",
  },
  {
    name: "MG_NO_L1_CONTENT_SKIP",
    purpose:
      "Set to 1 to stop the pattern layer from skipping files that look minified or generated. Use it when a build output genuinely needs pattern coverage. Deep analysis is unaffected by that skip either way.",
  },
  {
    name: "MG_PY_SSA_TIMEOUT",
    purpose: "Per-file timeout for the Python SSA engine (seconds).",
  },
  {
    name: "HTTPS_PROXY / NO_PROXY",
    purpose:
      "Honored by the Python standard library for every outbound HTTPS call MetricGuard makes (license, credits, upload, live providers). MetricGuard installs no proxy handling of its own, so standard-library behavior applies.",
  },
  {
    name: "SSL_CERT_FILE / SSL_CERT_DIR",
    purpose:
      "Honored by the Python standard library when validating TLS certificates, which is how a corporate certificate authority bundle is trusted. MetricGuard does not build a custom TLS context.",
    redactionRisk: "path",
  },
  {
    name: "NO_COLOR",
    purpose: "Disable ANSI color output. Set to any non-empty value.",
  },
  {
    name: "CI / GITHUB_ACTIONS",
    purpose:
      "Auto-detected by the CLI to enable CI-friendly output (no spinners, plain rendering).",
  },
];
