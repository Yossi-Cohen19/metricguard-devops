// Plan 4 Phase 2 Task 9.2 — typed PolicyResult fixtures for /policies dev render.
//
// This module ships three named fixtures plus a `getPoliciesFixture()` helper
// that returns the canonical "all four Spec §6.2 surfaces light up" payload.
// It exists so the /policies page can render the drift ribbon, scope matrix,
// policy source panel, and violation→findings bridge on first paint in dev
// without round-tripping the live SaaS API.
//
// Consumed by:
//   - tests/lib/policies-fixtures.test.ts          (Plan 2 Inc 4 Task 4.1 pins)
//   - tests/lib/policies-fixtures-spec62.test.ts   (Plan 4 Phase 2 Task 9.2)
//
// The shape is the canonical `PolicyResult` from `./types`. The fixtures stay
// pure data — no React, no clock reads, no env reads. They are safe to import
// from both server- and client-side modules.

import type { PolicyResult } from './types';

// ---------------------------------------------------------------------------
// YAML body — long enough (>=200 chars) for PolicySourcePanel to render the
// full source view instead of falling back to its hash-only degraded mode.
// ---------------------------------------------------------------------------

const POLICY_BODY_V1 = `# metricguard-policy.yml — v1 (billing-service)
version: 1
fail_on:
  critical: 0
  high: 5
cost:
  max_daily_usd: 250
  max_monthly_usd: 7000
scopes:
  prod:
    fail_on:
      critical: 0
  staging:
    fail_on:
      critical: 2
  dev:
    fail_on:
      critical: 10
`;

const POLICY_BODY_V2 = `# metricguard-policy.yml — v2 (billing-service, post-tightening)
version: 1
fail_on:
  critical: 0
  high: 2
cost:
  max_daily_usd: 180
  max_monthly_usd: 5000
scopes:
  prod:
    fail_on:
      critical: 0
      high: 0
  staging:
    fail_on:
      critical: 1
  dev:
    fail_on:
      critical: 5
`;

// ---------------------------------------------------------------------------
// Canonical "all four §6.2 surfaces lit" fixture — 8 rows.
//
// Row layout (oldest → newest):
//   1. billing-service @ hash_v1 (PASS)                      ⟵ drift baseline
//   2. billing-service @ hash_v2 (FAIL, 3 violations w/ ids) ⟵ drift target +
//                                                              bridge source +
//                                                              source panel
//   3. payments-api    @ hash_v1 (PASS, scope:prod row)      ⟵ scope: prod
//   4. payments-api    @ hash_v1 (FAIL, scope:staging)       ⟵ scope: staging
//   5. payments-api    @ hash_v1 (FAIL, scope:dev)           ⟵ scope: dev
//   6. checkout-svc    @ hash_v1 (PASS)
//   7. ledger-svc      @ hash_v1 (PASS)
//   8. fraud-detector  @ hash_v1 (PASS)
//
// Notes:
//   - Two billing-service rows with distinct policy_hash values within the
//     default 30-day lookback → deriveDrift surfaces 1 entry.
//   - payments-api rows distribute violation.scope across prod / staging /
//     dev → deriveScopeMatrix surfaces ≥3 distinct scope rows.
//   - Row 2's policy_body is POLICY_BODY_V2 (>=200 chars) →
//     PolicySourcePanel renders full YAML.
//   - Row 2 carries 3 violations, each with finding_ids →
//     ViolationToFindingsBridge renders 3 "View N findings" links.
// ---------------------------------------------------------------------------

// Pinned timestamps so deriveDrift / deriveScopeMatrix produce deterministic
// output across runs. The newest is row 2; everything else is older.
const T = {
  row1: '2026-06-20T10:00:00.000Z',
  row2: '2026-06-28T10:14:22.000Z',
  row3: '2026-06-21T08:00:00.000Z',
  row4: '2026-06-22T08:00:00.000Z',
  row5: '2026-06-23T08:00:00.000Z',
  row6: '2026-06-24T08:00:00.000Z',
  row7: '2026-06-25T08:00:00.000Z',
  row8: '2026-06-26T08:00:00.000Z',
};

const HASH_BILLING_V1 = 'a3f1b9c2e5f60718293a4b5c6d7e8f90';
const HASH_BILLING_V2 = '7c0d44ab17e3990b4c6d7e8f9011223a';
const HASH_PAYMENTS_V1 = 'b8e2d4a6c1f08394a5b6c7d8e9f01020';
const HASH_CHECKOUT_V1 = 'd1c2b3a4e5f60798877665544332211f';
const HASH_LEDGER_V1 = 'e2f3a4b5c6d70819203040506070809a';
const HASH_FRAUD_V1 = 'f3a4b5c6d7e80910111213141516171b';

export const fixturePolicyResultsWithDrift: PolicyResult[] = [
  // Row 1 — billing-service baseline (PASS, hash_v1)
  {
    id: 'pol-evt-001',
    report_id: 'rep-1001',
    org_id: 'org-demo',
    policy_hash: HASH_BILLING_V1,
    passed: true,
    evaluated_at: T.row1,
    repository: 'acme/billing-service',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
  // Row 2 — billing-service post-tightening (FAIL, hash_v2, 3 violations)
  {
    id: 'pol-evt-002',
    report_id: 'rep-1002',
    org_id: 'org-demo',
    policy_hash: HASH_BILLING_V2,
    passed: false,
    evaluated_at: T.row2,
    repository: 'acme/billing-service',
    policy_body: POLICY_BODY_V2,
    policy_body_format: 'yaml',
    violations: [
      {
        rule: 'cost.max_daily_usd',
        message: 'Projected daily metric cost exceeds budget',
        threshold: '$180.00',
        actual: '$412.80',
        scope: 'prod',
        finding_ids: ['fnd-1001', 'fnd-1002', 'fnd-1003'],
      },
      {
        rule: 'fail_on.critical',
        message: 'critical findings exceed 0 in prod scope',
        threshold: '0',
        actual: '4',
        scope: 'prod',
        finding_ids: ['fnd-1010', 'fnd-1011', 'fnd-1012', 'fnd-1013'],
      },
      {
        rule: 'fail_on.high',
        message: 'high findings exceed 2 in staging scope',
        threshold: '2',
        actual: '7',
        scope: 'staging',
        finding_ids: ['fnd-1020', 'fnd-1021'],
      },
    ],
  },
  // Row 3 — payments-api PASS (no violation; included so scope:prod row exists)
  {
    id: 'pol-evt-003',
    report_id: 'rep-1003',
    org_id: 'org-demo',
    policy_hash: HASH_PAYMENTS_V1,
    passed: true,
    evaluated_at: T.row3,
    repository: 'acme/payments-api',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
  // Row 4 — payments-api FAIL with scope:staging
  {
    id: 'pol-evt-004',
    report_id: 'rep-1004',
    org_id: 'org-demo',
    policy_hash: HASH_PAYMENTS_V1,
    passed: false,
    evaluated_at: T.row4,
    repository: 'acme/payments-api',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [
      {
        rule: 'fail_on.critical',
        message: 'critical findings exceed staging threshold',
        threshold: '1',
        actual: '3',
        scope: 'staging',
        finding_ids: ['fnd-2001'],
      },
    ],
  },
  // Row 5 — payments-api FAIL with scope:dev
  {
    id: 'pol-evt-005',
    report_id: 'rep-1005',
    org_id: 'org-demo',
    policy_hash: HASH_PAYMENTS_V1,
    passed: false,
    evaluated_at: T.row5,
    repository: 'acme/payments-api',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [
      {
        rule: 'fail_on.high',
        message: 'high findings exceed dev threshold',
        threshold: '5',
        actual: '8',
        scope: 'dev',
        finding_ids: ['fnd-3001', 'fnd-3002'],
      },
    ],
  },
  // Row 6 — checkout-svc PASS
  {
    id: 'pol-evt-006',
    report_id: 'rep-1006',
    org_id: 'org-demo',
    policy_hash: HASH_CHECKOUT_V1,
    passed: true,
    evaluated_at: T.row6,
    repository: 'acme/checkout-svc',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
  // Row 7 — ledger-svc PASS
  {
    id: 'pol-evt-007',
    report_id: 'rep-1007',
    org_id: 'org-demo',
    policy_hash: HASH_LEDGER_V1,
    passed: true,
    evaluated_at: T.row7,
    repository: 'acme/ledger-svc',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
  // Row 8 — fraud-detector PASS
  {
    id: 'pol-evt-008',
    report_id: 'rep-1008',
    org_id: 'org-demo',
    policy_hash: HASH_FRAUD_V1,
    passed: true,
    evaluated_at: T.row8,
    repository: 'acme/fraud-detector',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
];

/** "Everything passing, no drift" variant for the no-evaluations-with-issues
 *  story. Every row passes with zero violations and the same policy_hash so
 *  deriveDrift returns []. */
export const fixturePolicyResultsNoDrift: PolicyResult[] = [
  {
    id: 'pol-evt-nd-1',
    report_id: 'rep-nd-1',
    org_id: 'org-demo',
    policy_hash: HASH_LEDGER_V1,
    passed: true,
    evaluated_at: '2026-06-25T10:00:00.000Z',
    repository: 'acme/ledger-svc',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
  {
    id: 'pol-evt-nd-2',
    report_id: 'rep-nd-2',
    org_id: 'org-demo',
    policy_hash: HASH_LEDGER_V1,
    passed: true,
    evaluated_at: '2026-06-26T10:00:00.000Z',
    repository: 'acme/ledger-svc',
    policy_body: POLICY_BODY_V1,
    policy_body_format: 'yaml',
    violations: [],
  },
];

/** Empty fixture for the empty-state story. */
export const fixturePolicyResultsEmpty: PolicyResult[] = [];

/**
 * Canonical Task 9.2 helper: returns the 8-row fixture seeded to light up all
 * four Spec 2 §6.2 surfaces on first paint.
 *
 * The return is a fresh shallow copy so mutating callers cannot corrupt the
 * shared module-level constant.
 */
export function getPoliciesFixture(): PolicyResult[] {
  return [...fixturePolicyResultsWithDrift];
}
