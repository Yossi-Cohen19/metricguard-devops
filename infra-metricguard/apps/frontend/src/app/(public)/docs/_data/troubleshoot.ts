import type { ReactNode } from "react";

export type TroubleshootLayer = "install" | "ssa" | "output" | "license";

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
    id: "go-ssa-timeout",
    title: "Go SSA times out on a monorepo",
    layer: "ssa",
    body: "Increase the per-module budget with --ssa-timeout 18000 (18,000s) or set MG_NO_DEEP_SCAN=1 for an emergency pass while you triage.",
  },
  {
    id: "java-classpath",
    title: "Java SSA can't resolve a third-party class",
    layer: "ssa",
    body: "Append your Maven/Gradle classpath via MG_JAVA_CLASSPATH so the analyzer can see external bytecode.",
  },
  {
    id: "ci-exits-zero",
    title: "CI exits 0 even though I see findings",
    layer: "output",
    body: "By default, scans don't fail builds. Add --fail-on high (or set fail_on_severity in metricguard.yml) to gate the pipeline.",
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
    body: "Add it to go.extra_sink_packages / csharp.extra_sink_namespaces / java.extra_sink_packages in metricguard.yml. See Precision controls.",
  },
  {
    id: "jwt-expired",
    title: "License JWT expired and CI is offline",
    layer: "license",
    body: "Enterprise JWTs are valid 30 days with a 7-day grace period after expiry. Refresh the token from the dashboard and ~/.metricguard/license.jwt re-validates automatically.",
  },
  {
    id: "json-ssa-missing",
    title: "Output JSON is missing the ssa_engines block on cache hit",
    layer: "output",
    body: "The v2 cache schema preserves engine summaries on hit, so this shouldn't happen on current builds. Run with --verbose and clear ~/.metricguard/cache/; file an issue with the verbose log.",
  },
];
