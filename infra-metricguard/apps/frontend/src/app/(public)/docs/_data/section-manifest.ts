export type DocsSection = {
  id: string;
  label: string;
  group: 'Getting Started' | 'Reference' | 'Integration' | 'Operations';
  blurb: string;
};

// Mirrors the TOC array in app/(public)/docs/page.tsx so search + nav stay aligned.
export const DOCS_SECTION_MANIFEST: DocsSection[] = [
  { id: 'quickstart',      label: 'Quickstart',                       group: 'Getting Started', blurb: 'pip install, scan, gate CI in three commands.' },
  { id: 'install',         label: 'Install & requirements',           group: 'Getting Started', blurb: 'Supported platforms, Python version, optional native binaries.' },
  { id: 'how-it-works',    label: 'How it works',                     group: 'Getting Started', blurb: 'Five-layer pipeline: Semgrep, DFA, SSA, infra scanners, reporters.' },
  { id: 'platforms',       label: 'Supported platforms',              group: 'Reference',       blurb: '22 languages and 36 observability platforms.' },
  { id: 'cli-reference',   label: 'CLI reference',                    group: 'Reference',       blurb: 'scan, rules, health, version subcommands.' },
  { id: 'rules',           label: 'Rules by language',                group: 'Reference',       blurb: 'Per-language rule prefixes with severity distribution.' },
  { id: 'scan-flags',      label: 'scan flag reference',              group: 'Reference',       blurb: 'Every flag accepted by metricguard scan.' },
  { id: 'output-formats',  label: 'Output formats',                   group: 'Reference',       blurb: 'Table, JSON, SARIF, JUnit.' },
  { id: 'live-api',        label: 'Live API integration (Enterprise)', group: 'Integration',    blurb: 'Datadog, Prometheus, CloudWatch, GCP, Azure.' },
  { id: 'ci-cd',           label: 'CI/CD integration',                group: 'Integration',     blurb: 'GitHub Actions, GitLab, Jenkins, Azure Pipelines, CircleCI, pre-commit.' },
  { id: 'suppression',     label: 'Suppression & baselines',          group: 'Operations',      blurb: 'Inline ignores, baseline snapshots, policy gates.' },
  { id: 'precision',       label: 'Precision controls',               group: 'Operations',      blurb: 'How we keep precision >83% and roll back regressions.' },
  { id: 'config',          label: 'Configuration file',               group: 'Operations',      blurb: 'metricguard.yml schema and worked examples.' },
  { id: 'env-vars',        label: 'Environment variables',            group: 'Operations',      blurb: 'License, network, debug, and live-provider env vars.' },
  { id: 'performance',     label: 'Performance & caching',            group: 'Operations',      blurb: 'Workers, timeouts, scan time vs repo size.' },
  { id: 'troubleshooting', label: 'Troubleshooting',                  group: 'Operations',      blurb: 'Common install, SSA, output, and license issues.' },
];
