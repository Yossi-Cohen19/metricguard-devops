import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

export type DocsSection = {
  id: string;
  label: string;
  group: 'Getting Started' | 'Reference' | 'Integration' | 'Operations';
  blurb: string;
};

// Grouped navigation for the docs shell and the source of the search index.
//
// This list is ordered by nav group ("Getting Started" first), while the TOC
// array in app/(public)/docs/page.tsx is ordered by position on the page, so
// the two orders differ by design. What must stay aligned is the SET of ids:
// every manifest entry needs a section that renders that anchor, and every TOC
// entry needs a manifest row, or nav links break and search loses a topic.
// `__tests__/section-manifest.test.ts` enforces that.
export const DOCS_SECTION_MANIFEST: DocsSection[] = [
  { id: 'quickstart',      label: 'Quickstart',                       group: 'Getting Started', blurb: 'Dashboard setup, then install, activate, scan, and gate CI in four commands.' },
  { id: 'install',         label: 'Install & requirements',           group: 'Getting Started', blurb: 'Supported platforms, Python version, runtime requirements, Java dependency resolution, Docker, and what is scanned or skipped.' },
  { id: 'how-it-works',    label: 'How it works',                     group: 'Getting Started', blurb: 'Six-layer pipeline: Semgrep, DFA, SSA, infrastructure and cloud scanners, Signal Quality, live cardinality.' },
  { id: 'platforms',       label: 'Supported platforms',              group: 'Reference',       blurb: `${SHARED_TRUST_NUMBERS.languages} languages and ${SHARED_TRUST_NUMBERS.platforms} observability platforms.` },
  { id: 'roi-methodology', label: 'ROI methodology',                  group: 'Reference',       blurb: 'Impact archetype defaults, pricing estimates, formula, and live telemetry override.' },
  { id: 'cli-reference',   label: 'CLI reference',                    group: 'Reference',       blurb: 'scan, rules, health, version subcommands.' },
  { id: 'rules',           label: 'Rules by language',                group: 'Reference',       blurb: 'Per-language rule prefixes with severity distribution.' },
  { id: 'scan-flags',      label: 'scan flag reference',              group: 'Reference',       blurb: 'Every flag accepted by metricguard scan.' },
  { id: 'output-formats',  label: 'Output formats',                   group: 'Reference',       blurb: 'JSON, SARIF, JUnit, executive report, compliance evidence, review file, PR comment.' },
  { id: 'json-fields',     label: 'JSON report fields',               group: 'Reference',       blurb: 'Field dictionary for the JSON report, the diagnostic envelope, and the developer sidecar.' },
  { id: 'exit-codes',      label: 'Exit codes',                       group: 'Reference',       blurb: 'What 0, 1, 2, 3, and 130 mean for scan, policy, upload, and activate.' },
  { id: 'live-api',        label: 'Live API integration (Enterprise)', group: 'Integration',    blurb: 'Dashboard-managed Datadog, Prometheus, CloudWatch, GCP, Azure, Mimir, Tempo, SigNoz, and the OTel router.' },
  { id: 'ci-cd',           label: 'CI/CD integration',                group: 'Integration',     blurb: 'GitHub Actions, GitLab, Jenkins, Azure Pipelines, CircleCI, pre-commit.' },
  { id: 'integrations',    label: 'Alerts & issue tracking',          group: 'Integration',     blurb: 'Slack webhook alerts and Jira issue creation from uploaded scans, with per-provider severity gates.' },
  { id: 'upload-api',      label: 'Report upload API',                group: 'Integration',     blurb: 'Authentication, size and depth caps, concurrency, and status codes for scripted SARIF upload.' },
  { id: 'suppression',     label: 'Suppression & baselines',          group: 'Operations',      blurb: 'Inline ignores, .metricguardignore, baseline snapshots, policy gates.' },
  { id: 'codeowners',      label: 'Team attribution via CODEOWNERS',  group: 'Operations',      blurb: 'CODEOWNERS parsing, owner precedence, team-scoped policy rules, and owner-coverage enforcement.' },
  { id: 'precision',       label: 'Precision controls',               group: 'Operations',      blurb: 'Custom metric sinks, the ORM schema registry, and the Signal Quality classifier.' },
  { id: 'config',          label: 'Configuration file',               group: 'Operations',      blurb: 'metricguard.yml schema and worked examples.' },
  { id: 'env-vars',        label: 'Environment variables',            group: 'Operations',      blurb: 'License, network, debug, and live-provider env vars.' },
  { id: 'performance',     label: 'CI performance & caching',         group: 'Operations',      blurb: 'Dependency caches, cache keys, diff scans, and SSA prescan persistence.' },
  { id: 'troubleshooting', label: 'Troubleshooting',                  group: 'Operations',      blurb: 'Common install, SSA, output, license, and billing issues.' },
];
