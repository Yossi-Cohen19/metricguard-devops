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
      { key: "cost", anchor: "#performance" },
      { key: "signal_classification", anchor: "#precision" },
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
