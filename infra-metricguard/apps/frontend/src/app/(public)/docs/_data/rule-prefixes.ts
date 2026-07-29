import rulesData from "./rules.generated.json";

export type RulePrefix = {
  // Identity (search-index consumers)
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

type GeneratedRule = {
  id: string;
  anchor: string;
  title: string;
  severity: string | null;
  severityMode: "fixed" | "evidence-based";
};
type GeneratedFamily = { id: string; label: string; ruleCount: number; rules: GeneratedRule[] };

const FAMILIES = rulesData.families as GeneratedFamily[];

/**
 * Every count and severity distribution below is DERIVED from
 * `rules.generated.json`, which `scripts/docs/export_rules_docs_data.py`
 * regenerates from the production rule sources and which
 * `tests/test_rules_docs_export.py` drift-guards on the engine side.
 *
 * Hand-maintained counts rotted badly once before (a rules-precision campaign
 * moved several families by hundreds of rules while these cards kept the old
 * numbers), so never reintroduce a literal here. `__tests__/rule-prefixes.test.ts`
 * re-derives every card from the catalog and fails if one drifts.
 */
function rulesOf(familyId: string, idPrefix?: string): GeneratedRule[] {
  const family = FAMILIES.find((f) => f.id === familyId);
  if (!family) throw new Error(`rules.generated.json has no family "${familyId}"`);
  return idPrefix ? family.rules.filter((r) => r.id.startsWith(idPrefix)) : family.rules;
}

/** info → critical density, counting only rules with a fixed severity. */
const SEVERITY_ORDER = ["info", "low", "medium", "high", "critical"] as const;

function severityBuckets(rules: GeneratedRule[]): [number, number, number, number, number] {
  const buckets: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const rule of rules) {
    if (rule.severityMode !== "fixed" || !rule.severity) continue;
    const index = SEVERITY_ORDER.indexOf(rule.severity as (typeof SEVERITY_ORDER)[number]);
    if (index >= 0) buckets[index] += 1;
  }
  return buckets;
}

function card(
  spec: Pick<RulePrefix, "id" | "label" | "language" | "blurb" | "href">,
  familyId: string,
  idPrefix?: string,
): RulePrefix {
  const rules = rulesOf(familyId, idPrefix);
  return {
    ...spec,
    prefix: spec.id,
    approxCount: rules.length,
    count: rules.length,
    severityBuckets: severityBuckets(rules),
  };
}

// `href` targets a family anchor on the generated /docs/rules index page
// (P9-DOC-013). The trailing-slash `/#` form matches the generated report
// `docs_url` shape (e.g. https://metricguard.io/docs/rules/#mg-rs-005).
export const DOCS_RULE_PREFIXES: RulePrefix[] = [
  card(
    {
      id: "MG-PY",
      label: "Python rules",
      language: "Python",
      blurb: "Python AST + DFA cross-module taint and Flask/FastAPI/Django decorator taint.",
      href: "/docs/rules/#python",
    },
    "python",
  ),
  card(
    {
      id: "MG-GO-SSA",
      label: "Go SSA rules",
      language: "Go",
      blurb:
        "Go SSA inter-procedural taint across roughly 204 modeled sinks, reported through HTTP, OS, DB, and ERR sub-prefixes.",
      href: "/docs/rules/#go",
    },
    "go",
    "MG-GO-SSA",
  ),
  card(
    {
      id: "MG-TS",
      label: "TypeScript rules",
      language: "TypeScript",
      blurb: "TS Semgrep + TS Compiler API SSA — HTTP, NestJS, NextJS, tRPC, AWS/GCP/Azure.",
      href: "/docs/rules/#typescript",
    },
    "typescript",
  ),
  card(
    {
      id: "MG-JAVA",
      label: "Java rules",
      language: "Java",
      blurb: "Java Semgrep + JDT SSA — Kafka, gRPC, Micrometer, AWS, JDBC sinks.",
      href: "/docs/rules/#java",
    },
    "java",
  ),
  card(
    {
      id: "MG-CS",
      label: "C# rules",
      language: "C#",
      blurb: "C# Semgrep + Roslyn SSA + Application Insights DFA sinks.",
      href: "/docs/rules/#csharp",
    },
    "csharp",
  ),
  card(
    {
      id: "MG-YAML",
      label: "YAML / config rules",
      language: "YAML",
      blurb: "Prometheus, OpenTelemetry, and Grafana YAML configuration scanners.",
      href: "/docs/rules/#yaml",
    },
    "yaml",
  ),
  card(
    {
      id: "MG-AWS-PY",
      label: "AWS Python SDK rules",
      language: "Python · AWS",
      blurb: "Proactive cloud SDK scanner for boto3 metric calls.",
      href: "/docs/rules/#cloud-aws",
    },
    "cloud-aws",
  ),
];

/** Alias for spec consumers — same data. */
export const RULE_PREFIXES = DOCS_RULE_PREFIXES;
