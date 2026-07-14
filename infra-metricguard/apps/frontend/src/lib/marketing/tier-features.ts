// Customer plans are Credits and Enterprise. The `payg` key is retained only
// as an internal checkout and component compatibility value.
export const TIERS = ['payg', 'enterprise'] as const;
export type TierKey = (typeof TIERS)[number];

export interface TierGroup {
  id: 'engines' | 'cicd' | 'reporting' | 'compliance' | 'support' | 'airgap';
  label: string;
}

export const TIER_GROUPS: readonly TierGroup[] = [
  { id: 'engines', label: 'Scanning engines' },
  { id: 'cicd', label: 'CI/CD' },
  { id: 'reporting', label: 'Reports and dashboard' },
  { id: 'compliance', label: 'Governance' },
  { id: 'support', label: 'Support' },
  { id: 'airgap', label: 'Offline and private deployment' },
] as const;

export type TierCell = string | boolean;

export interface TierFeatureRow {
  id: string;
  group: TierGroup['id'];
  label: string;
  hint?: string;
  values: Record<TierKey, TierCell>;
}

export const TIER_FEATURES: readonly TierFeatureRow[] = [
  { id: 'eng-langs', group: 'engines', label: '22 supported languages', values: { payg: true, enterprise: true } },
  { id: 'eng-rules', group: 'engines', label: 'MetricGuard rule pack', values: { payg: true, enterprise: true } },
  { id: 'eng-dfa', group: 'engines', label: '22 data-flow engines', values: { payg: true, enterprise: true } },
  { id: 'eng-ssa', group: 'engines', label: 'Go, TypeScript, C#, Java, and Python SSA', values: { payg: true, enterprise: true } },

  { id: 'ci-action', group: 'cicd', label: 'GitHub Action', values: { payg: 'One credit per completed scan', enterprise: 'Unlimited' } },
  { id: 'ci-diff', group: 'cicd', label: 'Changed-file scans with --diff', values: { payg: true, enterprise: true } },
  { id: 'ci-formats', group: 'cicd', label: 'JSON, SARIF, and JUnit reports', values: { payg: true, enterprise: true } },
  { id: 'ci-policy', group: 'cicd', label: 'Policies and fail-on gates', values: { payg: true, enterprise: true } },
  { id: 'ci-staged', group: 'cicd', label: 'Staged-file scans with --staged', values: { payg: false, enterprise: true } },
  { id: 'ci-pr', group: 'cicd', label: 'Generated pull-request comment files', hint: 'MetricGuard creates the Markdown file; your workflow posts it.', values: { payg: false, enterprise: true } },

  { id: 'rep-cost', group: 'reporting', label: 'Modeled financial impact per finding', values: { payg: true, enterprise: true } },
  { id: 'rep-exec', group: 'reporting', label: 'Executive report', values: { payg: 'Included in the scan credit', enterprise: 'Included' } },
  { id: 'rep-dashboard', group: 'reporting', label: 'Hosted dashboard and scan history', values: { payg: true, enterprise: true } },
  { id: 'rep-upload-scan', group: 'reporting', label: 'Dashboard upload with a scan', values: { payg: 'Included in the scan credit', enterprise: 'Included' } },
  { id: 'rep-upload-standalone', group: 'reporting', label: 'Standalone report upload', values: { payg: 'One credit', enterprise: 'Included' } },

  { id: 'comp-codeowners', group: 'compliance', label: 'CODEOWNERS team routing', values: { payg: true, enterprise: true } },
  { id: 'comp-policy', group: 'compliance', label: 'Policy file and severity gates', values: { payg: true, enterprise: true } },
  { id: 'comp-evidence', group: 'compliance', label: 'Hash-sealed compliance evidence file', values: { payg: 'Included in the scan credit', enterprise: 'Included' } },
  { id: 'comp-lcfl', group: 'compliance', label: 'Live Cardinality Feedback', hint: 'Available after an Enterprise provider is explicitly configured and enabled.', values: { payg: false, enterprise: true } },

  { id: 'sup-email', group: 'support', label: 'Email support', hint: 'Product, technical, billing, privacy, and security help uses support@metricguard.io.', values: { payg: 'Best-effort', enterprise: 'Terms set in your agreement' } },

  { id: 'air-offline', group: 'airgap', label: 'Installed signed license with MG_LICENSE_OFFLINE=1', hint: 'Skips MetricGuard license refresh, revocation refresh, and dashboard-managed provider configuration. It is not a process-wide network block.', values: { payg: false, enterprise: true } },
  { id: 'air-onprem', group: 'airgap', label: 'On-premises or private deployment', hint: 'Contact contact@metricguard.io to discuss an Enterprise arrangement.', values: { payg: false, enterprise: 'By agreement' } },
  { id: 'air-no-telemetry', group: 'airgap', label: 'True no-egress operation', hint: 'Disable uploads and external providers, preload dependencies, and enforce egress at the runner, container, or network boundary.', values: { payg: false, enterprise: 'Deployment-enforced' } },
];
