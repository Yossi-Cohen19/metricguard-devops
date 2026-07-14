// 2026-06-09 — Open Source CLI tier removed. MetricGuard ships exactly two paid
// plans: Pay-as-you-Go Credits and Enterprise. There is no free / OSS customer
// tier; the matrix data model reflects that and other surfaces (feature-matrix,
// pricing cards, FAQ) follow.
export const TIERS = ['payg', 'enterprise'] as const;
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
  // --- Engines (4 rows) — same scanner across both paid tiers ---
  { id: 'eng-langs', group: 'engines', label: 'Languages', values: { payg: '22', enterprise: '22' } },
  { id: 'eng-semgrep', group: 'engines', label: 'Semgrep rule pack (2,063 MG-* rules)', values: { payg: true, enterprise: true } },
  { id: 'eng-dfa', group: 'engines', label: 'Deep Scan DFA (22 engines)', values: { payg: true, enterprise: true } },
  { id: 'eng-ssa', group: 'engines', label: 'SSA: Go / TS / C# / Java / Python', values: { payg: true, enterprise: true } },
  // --- CI/CD (5 rows) — automation is Enterprise-only ---
  { id: 'ci-baseline', group: 'cicd', label: 'Baseline + delta scans (local)', values: { payg: true, enterprise: true } },
  { id: 'ci-action', group: 'cicd', label: 'GitHub Action', values: { payg: false, enterprise: true } },
  { id: 'ci-staged', group: 'cicd', label: '--staged pre-commit + --pr-comment-file', values: { payg: false, enterprise: true } },
  { id: 'ci-pr', group: 'cicd', label: 'PR comments with guidance snippets', values: { payg: false, enterprise: true } },
  { id: 'ci-unlimited', group: 'cicd', label: 'Unlimited scans', values: { payg: 'Per credit', enterprise: true } },
  // --- Reporting (6 rows) ---
  { id: 'rep-sarif', group: 'reporting', label: 'SARIF export', values: { payg: true, enterprise: true } },
  { id: 'rep-junit', group: 'reporting', label: 'JUnit XML + JSON', values: { payg: true, enterprise: true } },
  { id: 'rep-cost', group: 'reporting', label: 'Static financial impact (per finding)', values: { payg: true, enterprise: true } },
  { id: 'rep-exec', group: 'reporting', label: 'Executive report', values: { payg: false, enterprise: true } },
  { id: 'rep-dashboard', group: 'reporting', label: 'Hosted dashboard + history', values: { payg: true, enterprise: true } },
  { id: 'rep-upload', group: 'reporting', label: 'SARIF dashboard upload', values: { payg: '1 credit / upload', enterprise: 'Unlimited' } },
  // --- Compliance (5 rows) ---
  { id: 'comp-codeowners', group: 'compliance', label: 'CODEOWNERS team routing', values: { payg: true, enterprise: true } },
  { id: 'comp-policy', group: 'compliance', label: 'Policy YAML (severity + budgets)', values: { payg: true, enterprise: true } },
  { id: 'comp-webhook', group: 'compliance', label: 'Policy webhook automation', values: { payg: false, enterprise: true } },
  { id: 'comp-evidence', group: 'compliance', label: 'Compliance evidence bundle', values: { payg: false, enterprise: true } },
  { id: 'comp-lcfl', group: 'compliance', label: 'Live Cardinality Feedback (LCFL)', hint: 'Dashboard-managed: Datadog, Prom, CloudWatch, GCP, Azure, Mimir, Tempo, SigNoz, and the OTel router.', values: { payg: false, enterprise: true } },
  // --- Support (3 rows) ---
  { id: 'sup-community', group: 'support', label: 'Community (GitHub issues)', values: { payg: true, enterprise: true } },
  { id: 'sup-slack', group: 'support', label: 'Slack / Jira routing + shared channel', values: { payg: false, enterprise: true } },
  { id: 'sup-sla', group: 'support', label: 'Support response', values: { payg: 'Best-effort', enterprise: 'By agreement' } },
  // --- Air-Gap (3 rows) ---
  { id: 'air-offline', group: 'airgap', label: 'Offline scanning with an installed signed license', hint: 'MG_LICENSE_OFFLINE disables MetricGuard license refresh, revoked-JTI updates, and dashboard-managed LCFL configuration fetches.', values: { payg: false, enterprise: true } },
  { id: 'air-onprem', group: 'airgap', label: 'On-prem / air-gap / self-hosted', hint: 'By arrangement — email sales with environment + compliance requirements', values: { payg: false, enterprise: true } },
  { id: 'air-no-telemetry', group: 'airgap', label: 'True no-egress deployment', hint: 'Disable uploads and external providers, preload dependencies/toolchains, and enforce egress at the firewall, container, or runner.', values: { payg: false, enterprise: 'Deployment-enforced' } },
];
