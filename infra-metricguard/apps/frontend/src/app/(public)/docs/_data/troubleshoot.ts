export type TroubleshootLayer = "install" | "ssa" | "output" | "license" | "billing";

export type TroubleshootItem = {
  id: string;
  title: string;
  layer: TroubleshootLayer;
  /** Plain-text body for search; render via the page if rich content needed. */
  body: string;
};

export const TROUBLESHOOT_ITEMS: TroubleshootItem[] = [
  {
    id: "tree-sitter-wheel",
    title: "\"tree-sitter\" wheel fails to install on ARM64 Linux",
    layer: "install",
    body: "Older base images may lack a prebuilt wheel. Use python:3.12-slim-bookworm or newer, or fall back to Semgrep-only mode by setting MG_NO_DEEP_SCAN=1.",
  },
  {
    id: "semgrep-arm64",
    title: "Semgrep version conflicts on EC2 ARM64",
    layer: "install",
    body: "Pin semgrep<1.158.0 while the upstream wheel is fixed. The CLI logs the active Semgrep version on --verbose.",
  },
  {
    id: "semgrep-missing",
    title: "Findings look thin and metricguard health reports no Semgrep",
    layer: "install",
    body: "The pattern layer is an optional extra. A bare pip install metricguard omits Semgrep and the tree-sitter grammars, so Layer 1 silently contributes nothing. Install metricguard[pro] (or metricguard[semgrep,deep_scan]) and re-run metricguard health.",
  },
  {
    id: "go-ssa-timeout",
    title: "Go SSA times out on a monorepo",
    layer: "ssa",
    body: "Increase the per-module budget with --ssa-timeout 18000 (18,000s) or set MG_NO_DEEP_SCAN=1 for an emergency pass while you triage. The same flag governs the TypeScript, C#, and Java analyzers.",
  },
  {
    id: "java-classpath",
    title: "Java SSA can't resolve a third-party class",
    layer: "ssa",
    body: "Append your Maven/Gradle classpath via MG_JAVA_CLASSPATH so the analyzer can see external bytecode, or let MetricGuard resolve it for you with MG_JAVA_AUTO_RESOLVE_DEPS=1. See Java dependency resolution under Install & requirements.",
  },
  {
    id: "java-version",
    title: "Java SSA fails with an unsupported class-file version",
    layer: "ssa",
    body: "The analyzer jar is compiled for Java 21. A Java 17 runtime raises an unsupported class-file or minimum-JVM-version error. Install a Java 21 runtime, or point MG_JAVA_SSA_BINARY at a jar executed by one.",
  },
  {
    id: "ci-exits-zero",
    title: "CI exits 0 even though I see findings",
    layer: "output",
    body: "By default, scans don't fail builds. Add --fail-on high (or set fail_on_severity in metricguard.yml) to gate the pipeline. The gate fires on findings at or above that severity, and only on actionable findings — suppressed noise never fails a build.",
  },
  {
    id: "ts-tsconfig",
    title: "TypeScript SSA reports 'tsconfig not found'",
    layer: "ssa",
    body: "The TS SSA engine walks up from each scanned file looking for package.json or tsconfig.json. Point metricguard scan at the directory that contains the config.",
  },
  {
    id: "wrapper-not-flagged",
    title: "An internal wrapper library isn't getting flagged",
    layer: "output",
    body: "Add it to go.extra_sink_packages / ts.extra_sink_packages / csharp.extra_sink_namespaces / java.extra_sink_packages in metricguard.yml. See Precision controls.",
  },
  {
    id: "large-file-skipped",
    title: "A file I expected to be scanned produced no findings",
    layer: "output",
    body: "Files above 1 MiB are skipped as an out-of-memory guard, with a 10 MiB allowance for JSON-flavor files. The pattern layer also skips minified and generated files; MG_NO_L1_CONTENT_SKIP=1 restores the pre-skip behavior. See What is scanned and what is skipped.",
  },
  {
    id: "jwt-expired",
    title: "License JWT expired and CI is offline",
    layer: "license",
    body: "License JWTs are valid for 30 days, with a hard 72-hour grace ceiling after expiry. Refresh the token from the dashboard, or re-run metricguard activate, and ~/.metricguard/license.jwt re-validates automatically.",
  },
  {
    id: "license-rotated",
    title: "CI fails with an unauthorized license after a key rotation",
    layer: "license",
    body: "Rotating the organization license key invalidates the previous key and its cached JWT immediately. Update MG_LICENSE_KEY in every pipeline and developer machine, then run metricguard activate with the new key. Rotation is admin-only and rate-limited to once per 24 hours.",
  },
  {
    id: "out-of-credits",
    title: "The scan stops with \"Out of credits\"",
    layer: "billing",
    body: "A Credits-tier scan reserves a credit before it starts, so an empty balance ends the run before analysis. Buy credits or redeem a coupon in Dashboard Credits, then re-run. Enterprise scans are not metered by credits.",
  },
  {
    id: "credit-after-crash",
    title: "A crashed or cancelled scan appears to have consumed a credit",
    layer: "billing",
    body: "Interrupting a scan releases its reservation, and any reservation left pending expires automatically within the hour. If MetricGuard cannot confirm credit completion it writes metricguard_credit_dispute.json next to your report; keep that file, do not start a separately metered upload, and send it to support@metricguard.io for reconciliation.",
  },
  {
    id: "upload-rejected",
    title: "An upload is rejected with 400, 402, 415, or 429",
    layer: "billing",
    body: "400 means the report body exceeded the size cap or nested deeper than 128 levels, 402 means the organization has no available credit, 415 means the request was not sent as JSON, and 429 means more than three uploads for the organization were in flight. Retry the cached payload with metricguard upload --last.",
  },
  {
    id: "json-ssa-missing",
    title: "Output JSON is missing the ssa_engines block on cache hit",
    layer: "output",
    body: "The v2 cache schema preserves engine summaries on hit, so this shouldn't happen on current builds. Run with --verbose and clear ~/.metricguard/prescan_cache/; file an issue with the verbose log.",
  },
];
