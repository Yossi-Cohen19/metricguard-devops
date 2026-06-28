export type RulePrefix = {
  // Identity (Task 8.8 + Task 7.1 search consumers)
  id: "MG-PY" | "MG-GO-SSA" | "MG-TS" | "MG-JAVA" | "MG-CS" | "MG-YAML" | "MG-AWS-PY";
  prefix: string;  // Same as id; kept for search-index compatibility
  label: string;
  language: string;
  blurb: string;
  approxCount: number;
  count: number;  // Same as approxCount; spec used different field name
  href: string;
  /** [density-1, density-2, density-3, density-4, density-5] — low → critical. */
  severityBuckets: [number, number, number, number, number];
};

// `href` targets a family anchor on the generated /docs/rules index page
// (P9-DOC-013). The trailing-slash `/#` form matches the generated report
// `docs_url` shape (e.g. https://metricguard.io/docs/rules/#mg-rs-005).
export const DOCS_RULE_PREFIXES: RulePrefix[] = [
  { id: "MG-PY",     prefix: "MG-PY",     label: "Python rules",         language: "Python",       blurb: "Python AST + DFA cross-module taint and Flask/FastAPI/Django decorator taint.", approxCount: 312, count: 312, href: "/docs/rules/#python",     severityBuckets: [22, 41, 96, 108, 45] },
  { id: "MG-GO-SSA", prefix: "MG-GO-SSA", label: "Go SSA rules",         language: "Go",           blurb: "Go SSA inter-procedural taint — 204 sinks, HTTP/OS/DB sub-prefixes.",          approxCount: 204, count: 204, href: "/docs/rules/#go",         severityBuckets: [9,  28, 72, 70,  25] },
  { id: "MG-TS",     prefix: "MG-TS",     label: "TypeScript rules",     language: "TypeScript",   blurb: "TS Semgrep + TS Compiler API SSA — HTTP, NestJS, NextJS, tRPC, AWS/GCP/Azure.", approxCount: 287, count: 287, href: "/docs/rules/#typescript", severityBuckets: [18, 56, 110, 78, 25] },
  { id: "MG-JAVA",   prefix: "MG-JAVA",   label: "Java rules",           language: "Java",         blurb: "Java Semgrep + JDT SSA — Kafka, gRPC, Micrometer, AWS, JDBC, ~350 sinks.",     approxCount: 350, count: 350, href: "/docs/rules/#java",       severityBuckets: [25, 60, 130, 95, 40] },
  { id: "MG-CS",     prefix: "MG-CS",     label: "C# rules",             language: "C#",           blurb: "C# Semgrep + Roslyn SSA + AppInsights DFA — ~120 sinks.",                       approxCount: 168, count: 168, href: "/docs/rules/#csharp",     severityBuckets: [12, 30, 68, 42,  16] },
  { id: "MG-YAML",   prefix: "MG-YAML",   label: "YAML / config rules",  language: "YAML",         blurb: "Prometheus, OTel, Telegraf, CloudWatch YAML/JSON infra scanners.",             approxCount: 92,  count: 92,  href: "/docs/rules/#yaml",       severityBuckets: [8,  22, 36, 20,  6] },
  { id: "MG-AWS-PY", prefix: "MG-AWS-PY", label: "AWS Python SDK rules", language: "Python · AWS", blurb: "Proactive cloud SDK scanner for boto3 metric calls (Enterprise).",             approxCount: 74,  count: 74,  href: "/docs/rules/#cloud-aws",  severityBuckets: [4,  16, 28, 20,  6] },
];

/** Alias for Task 8.8 spec consumers — same data. */
export const RULE_PREFIXES = DOCS_RULE_PREFIXES;
