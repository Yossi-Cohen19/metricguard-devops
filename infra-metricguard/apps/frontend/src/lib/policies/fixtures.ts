// Plan 2 Inc 4 Task 4.1 — deterministic fixtures consumed by every later
// Increment-4 task (violation drilldown drawer, policy preview panel, no-drift
// state, empty state). Kept in src/ (not tests/) so Storybook / preview routes
// can import them too.

import type { PolicyResult } from './types';

const SAMPLE_POLICY_YAML = `# metricguard-policy.yml
version: 1
budgets:
  daily_usd_max: 250
gates:
  fail_on_severity: high
rules:
  - id: cost.max_daily_usd
    threshold: 250
  - id: cardinality.max_label_values
    threshold: 10000
`;

export const fixturePolicyResultsWithDrift: PolicyResult[] = [
  {
    id: 'pol-evt-001',
    report_id: 'rep-9001',
    org_id: 'org-demo',
    policy_hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    passed: false,
    evaluated_at: '2026-05-31T09:14:22.000Z',
    repository: 'acme/payments-api',
    policy_body: SAMPLE_POLICY_YAML,
    policy_body_format: 'yaml',
    violations: [
      {
        rule: 'cost.max_daily_usd',
        message: 'Projected daily metric cost exceeds budget',
        threshold: '$250.00',
        actual: '$412.80',
        scope: 'repository',
        finding_ids: ['fnd-1001', 'fnd-1002', 'fnd-1014'],
      },
      {
        rule: 'cardinality.max_label_values',
        message: 'Label `user_id` projected to exceed 10k unique values',
        threshold: '10000',
        actual: '~48000',
        scope: 'repository',
        finding_ids: ['fnd-1002'],
      },
    ],
  },
  {
    id: 'pol-evt-002',
    report_id: 'rep-9002',
    org_id: 'org-demo',
    policy_hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    passed: false,
    evaluated_at: '2026-05-30T17:42:01.000Z',
    repository: 'acme/checkout-svc',
    policy_body: SAMPLE_POLICY_YAML,
    policy_body_format: 'yaml',
    violations: [
      {
        rule: 'gates.fail_on_severity',
        message: '2 high-severity findings block this PR',
        threshold: 'high',
        actual: '2 high',
        scope: 'repository',
        finding_ids: ['fnd-2001', 'fnd-2002'],
      },
    ],
  },
  {
    id: 'pol-evt-003',
    report_id: 'rep-9003',
    org_id: 'org-demo',
    policy_hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    passed: true,
    evaluated_at: '2026-05-29T08:05:11.000Z',
    repository: 'acme/notifications',
    policy_body: SAMPLE_POLICY_YAML,
    policy_body_format: 'yaml',
    violations: [],
  },
];

export const fixturePolicyResultsNoDrift: PolicyResult[] = [
  {
    id: 'pol-evt-100',
    report_id: 'rep-9100',
    org_id: 'org-demo',
    policy_hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    passed: true,
    evaluated_at: '2026-05-31T09:14:22.000Z',
    repository: 'acme/payments-api',
    policy_body: SAMPLE_POLICY_YAML,
    policy_body_format: 'yaml',
    violations: [],
  },
  {
    id: 'pol-evt-101',
    report_id: 'rep-9101',
    org_id: 'org-demo',
    policy_hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    passed: true,
    evaluated_at: '2026-05-30T17:42:01.000Z',
    repository: 'acme/checkout-svc',
    policy_body: SAMPLE_POLICY_YAML,
    policy_body_format: 'yaml',
    violations: [],
  },
];

export const fixturePolicyResultsEmpty: PolicyResult[] = [];
