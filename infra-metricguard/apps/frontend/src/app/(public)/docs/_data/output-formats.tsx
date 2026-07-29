export type OutputFormat = {
  id: "json" | "sarif" | "junit";
  label: string;
  description: string;
  command: string;
  filename?: string;
  /** Anchor IDs in the docs page that the JSON keys link to. */
  highlights?: { key: string; anchor: string }[];
};

export const OUTPUT_FORMATS: OutputFormat[] = [
  {
    id: "json",
    label: "JSON (default)",
    description:
      "Default format — machine-readable structured findings used by the SaaS dashboard and custom pipelines. A human-readable Scan Complete summary (risk grade, blast radius, signal-quality bars) also prints to the console on every scan.",
    command: "metricguard scan . --format json --output report.json",
    filename: "report.json",
    highlights: [
      { key: "severity", anchor: "#precision" },
      { key: "cost", anchor: "#roi-methodology" },
      { key: "signal_classification", anchor: "#precision" },
      { key: "every field", anchor: "#json-fields" },
    ],
  },
  {
    id: "sarif",
    label: "SARIF",
    description:
      "SARIF 2.1.0 with edition info, scan tier, and engine validation per finding. Upload via github/codeql-action/upload-sarif.",
    command: "metricguard scan . --format sarif --output results.sarif",
    filename: "results.sarif",
  },
  {
    id: "junit",
    label: "JUnit XML",
    description:
      "Test-style XML for Jenkins, GitLab, and Azure DevOps trend dashboards. Critical and high findings become failing testcases; lower severities stay visible in testcase output.",
    command: "metricguard scan . --format junit --output results.xml",
    filename: "results.xml",
  },
];

/**
 * Side artifacts a scan can also produce. These are NOT `--format` values —
 * `--format` accepts json, sarif, and junit only, and `output-ci-data.test.ts`
 * pins that list — so they live in their own array and render as a second
 * group in the Output formats section.
 */
export type OutputArtifact = {
  id: "executive" | "evidence" | "review" | "pr-comment";
  label: string;
  description: string;
  command: string;
  filename: string;
  enterpriseOnly?: boolean;
};

export const OUTPUT_ARTIFACTS: OutputArtifact[] = [
  {
    id: "executive",
    label: "Executive report",
    description:
      "Markdown Cardinality Risk Report for engineering and finance leadership. Sections cover the executive summary, signal quality, quick wins, a sprint plan, per-finding TRUE DANGER and NEEDS REVIEW detail, cost and impact analysis, a hotspot map, a rule breakdown, a team leaderboard, engine transparency, and any policy violations. A file-backed JSON scan writes the same report automatically as a .md sibling unless --no-paired-md is set.",
    command: "metricguard scan . --report executive --report-file cardinality-risk.md",
    filename: "cardinality-risk.md",
  },
  {
    id: "evidence",
    label: "Compliance evidence",
    description:
      "Markdown attestation for SOC 2 and ISO 27001 audit trails: scan metadata, the policy configuration in force, an attestation checklist, the full finding inventory, and any policy violations. MetricGuard also writes a detached <file>.sha256 sibling holding the document hash and a hash over every finding fingerprint, so an auditor can verify out of band with sha256sum -c that nothing was edited or removed after the scan. The file documents your scan; it is not a certification of MetricGuard.",
    command: "metricguard scan . --evidence audit.md",
    filename: "audit.md",
  },
  {
    id: "review",
    label: "Remediation review file",
    description:
      "Human-readable remediation guidance grouped by file, with the rule, the reason, and a REMOVE/INSERT line pair per finding. It is deliberately not a unified diff: git apply, git am, and patch cannot consume it, which keeps a suggested fix from being applied unreviewed.",
    command: "metricguard scan . --export-patch fixes.review",
    filename: "fixes.review",
  },
  {
    id: "pr-comment",
    label: "Pull-request comment (Enterprise)",
    description:
      "Markdown sized for a single pull-request comment: an executive summary, a findings table with file and line links, and copy-and-paste fix blocks. Long reports are truncated with a footer rather than rejected by the API. MetricGuard writes the file; your workflow posts it, for example with gh pr comment $PR --body-file.",
    command: "metricguard scan . --diff origin/main --pr-comment-file pr.md",
    filename: "pr.md",
  },
];
