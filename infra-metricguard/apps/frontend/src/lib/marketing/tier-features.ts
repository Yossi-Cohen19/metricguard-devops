export const TIERS = ['payg', 'enterprise', 'oss'] as const;
export type TierKey = (typeof TIERS)[number];

export interface TierGroup {
  id: 'engines' | 'cicd' | 'reporting' | 'compliance' | 'support' | 'airgap';
  label: string;
}

export const TIER_GROUPS: readonly TierGroup[] = [
  { id: 'engines', label: 'Engines' },
  { id: 'cicd', label: 'CI/CD' },
  { id: 'reporting', label: 'Reporting' },
  { id: 'compliance', label: 'Compliance' },
  { id: 'support', label: 'Support' },
  { id: 'airgap', label: 'Air-Gap' },
] as const;

/**
 * A cell value is either a string (e.g. '22 languages', 'Unlimited')
 * or a boolean (rendered as check / dash by the matrix component).
 */
export type TierCell = string | boolean;

export interface TierFeatureRow {
  id: string;
  group: TierGroup['id'];
  label: string;
  /** Optional one-line clarification under the label. */
  hint?: string;
  values: Record<TierKey, TierCell>;
}

export const TIER_FEATURES: readonly TierFeatureRow[] = [
  // --- Engines (4 rows) ---
  { id: 'eng-langs', group: 'engines', label: 'Languages', values: { payg: '22', enterprise: '22', oss: '22' } },
  { id: 'eng-semgrep', group: 'engines', label: 'Semgrep rule pack (1,984 MG-* rules)', values: { payg: true, enterprise: true, oss: true } },
  { id: 'eng-dfa', group: 'engines', label: 'Deep Scan DFA (22 engines)', values: { payg: true, enterprise: true, oss: false } },
  { id: 'eng-ssa', group: 'engines', label: 'SSA: Go / TS / C# / Java / Python', values: { payg: true, enterprise: true, oss: false } },
  // --- CI/CD (3 rows) ---
  { id: 'ci-action', group: 'cicd', label: 'GitHub Action', values: { payg: true, enterprise: true, oss: true } },
  { id: 'ci-pr', group: 'cicd', label: 'PR comment / suggestion blocks', values: { payg: true, enterprise: true, oss: false } },
  { id: 'ci-baseline', group: 'cicd', label: 'Baseline + delta scans', values: { payg: true, enterprise: true, oss: false } },
  // --- Reporting (5 rows) ---
  { id: 'rep-sarif', group: 'reporting', label: 'SARIF export', values: { payg: true, enterprise: true, oss: true } },
  { id: 'rep-junit', group: 'reporting', label: 'JUnit XML', values: { payg: true, enterprise: true, oss: true } },
  { id: 'rep-cost', group: 'reporting', label: 'FinOps cost estimates (per finding)', values: { payg: true, enterprise: true, oss: false } },
  { id: 'rep-exec', group: 'reporting', label: 'Executive report', values: { payg: false, enterprise: true, oss: false } },
  { id: 'rep-dashboard', group: 'reporting', label: 'Hosted dashboard + history', values: { payg: true, enterprise: true, oss: false } },
  // --- Compliance (4 rows) ---
  { id: 'comp-evidence', group: 'compliance', label: 'Compliance evidence bundle', values: { payg: false, enterprise: true, oss: false } },
  { id: 'comp-codeowners', group: 'compliance', label: 'CODEOWNERS team routing', values: { payg: true, enterprise: true, oss: false } },
  { id: 'comp-policy', group: 'compliance', label: 'Policy YAML (severity + budgets)', values: { payg: true, enterprise: true, oss: false } },
  { id: 'comp-lcfl', group: 'compliance', label: 'Live Cardinality Feedback (LCFL)', hint: 'Datadog, Prom, CloudWatch, GCP, Azure, Mimir, Tempo, SigNoz, OTel router', values: { payg: false, enterprise: true, oss: false } },
  // --- Support (3 rows) ---
  { id: 'sup-community', group: 'support', label: 'Community (GitHub issues)', values: { payg: true, enterprise: true, oss: true } },
  { id: 'sup-slack', group: 'support', label: 'Shared Slack channel', values: { payg: false, enterprise: true, oss: false } },
  { id: 'sup-sla', group: 'support', label: 'Response SLA', values: { payg: 'Best-effort', enterprise: 'Next business day', oss: 'Community' } },
  // --- Air-Gap (3 rows) ---
  { id: 'air-offline', group: 'airgap', label: 'Offline license grace (7d)', values: { payg: true, enterprise: true, oss: true } },
  { id: 'air-onprem', group: 'airgap', label: 'On-prem / self-hosted', values: { payg: false, enterprise: true, oss: false } },
  { id: 'air-no-telemetry', group: 'airgap', label: 'Zero outbound calls when offline flag set', values: { payg: true, enterprise: true, oss: true } },
];
