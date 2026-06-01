export type RulePrefix = {
  prefix: string;
  language: string;
  blurb: string;
  approxCount: number;
};

// 7 prefixes match spec §7.5 — used by the search index now, by the teaser grid in Inc 8.
export const DOCS_RULE_PREFIXES: RulePrefix[] = [
  { prefix: 'MG-PY',      language: 'Python',     blurb: 'Python AST + DFA cross-module taint and Flask/FastAPI/Django decorator taint.', approxCount: 180 },
  { prefix: 'MG-GO-SSA',  language: 'Go',         blurb: 'Go SSA inter-procedural taint — 154+ sinks, HTTP/OS/DB sub-prefixes.',         approxCount: 154 },
  { prefix: 'MG-TS',      language: 'TypeScript', blurb: 'TS Semgrep + TS Compiler API SSA — HTTP, NestJS, NextJS, tRPC, AWS/GCP/Azure.', approxCount: 220 },
  { prefix: 'MG-JAVA',    language: 'Java',       blurb: 'Java Semgrep + JDT SSA — Kafka, gRPC, Micrometer, AWS, JDBC, ~350 sinks.',     approxCount: 350 },
  { prefix: 'MG-CS',      language: 'C#',         blurb: 'C# Semgrep + Roslyn SSA + AppInsights DFA — ~120 sinks.',                       approxCount: 120 },
  { prefix: 'MG-YAML',    language: 'YAML',       blurb: 'Prometheus, OTel, Telegraf, CloudWatch YAML/JSON infra scanners.',             approxCount: 90  },
  { prefix: 'MG-AWS-PY',  language: 'AWS SDK',    blurb: 'Proactive cloud SDK scanner for boto3 metric calls (Enterprise).',             approxCount: 45  },
];
