// Plan 2 Inc 4 Task 4.5 — ScopeMatrixCard unit tests.
//
// Adapted from the plan literal: the actual fixture exported by
// `src/lib/policies/fixtures.ts` is the const `fixturePolicyResultsWithDrift`
// (not a function), and its violations all use `scope: 'repository'`. The
// plan's assertions about `scope:prod` + `scope:default` rows therefore
// require a local fixture that exercises the matrix's "distinct scope per
// violation" + "default scope when missing" semantics in
// `deriveScopeMatrix`. The behavioral contract — "card title + one row per
// distinct scope, empty-state hint when results=[], 7-column cap" — is
// preserved with the lane-47 rule that empty/default-only states render
// nothing because the matrix carries no useful signal for a single default
// scope.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScopeMatrixCard } from '@/components/dashboard/policies/scope-matrix-card';
import type { PolicyResult } from '@/lib/policies/types';

function makeResults(): PolicyResult[] {
  // Two evaluations: the first fails in scope:prod, the second is overall
  // failing with a violation that has no scope (so deriveScopeMatrix falls
  // back to scope:default).
  return [
    {
      id: 'pol-evt-A',
      report_id: 'rep-A',
      org_id: 'org-demo',
      policy_hash: 'a1b2c3',
      passed: false,
      evaluated_at: '2026-05-30T10:00:00.000Z',
      repository: 'acme/payments-api',
      policy_body: 'version: 1\n',
      policy_body_format: 'yaml',
      violations: [
        {
          rule: 'fail_on.critical',
          message: 'critical findings exceed 0',
          scope: 'scope:prod',
          finding_ids: ['f-1'],
        },
      ],
    },
    {
      id: 'pol-evt-B',
      report_id: 'rep-B',
      org_id: 'org-demo',
      policy_hash: 'a1b2c3',
      passed: false,
      evaluated_at: '2026-05-31T10:00:00.000Z',
      repository: 'acme/checkout-svc',
      policy_body: 'version: 1\n',
      policy_body_format: 'yaml',
      violations: [
        {
          rule: 'cost.max_daily_usd',
          message: 'projected cost exceeds budget',
          // No scope → deriveScopeMatrix routes to 'scope:default'.
          finding_ids: ['f-2'],
        },
      ],
    },
  ];
}

describe('<ScopeMatrixCard />', () => {
  it('renders the card title + one row per distinct scope', () => {
    render(<ScopeMatrixCard results={makeResults()} />);
    expect(screen.getByRole('heading', { name: /scope matrix/i })).toBeInTheDocument();
    // scope:prod + scope:default are both present in the fixture
    expect(screen.getByText('scope:prod')).toBeInTheDocument();
    expect(screen.getByText('scope:default')).toBeInTheDocument();
  });

  it('hides the card when results is []', () => {
    const { container } = render(<ScopeMatrixCard results={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('hides the card when the org only has the default scope', () => {
    const defaultOnly = makeResults().map((row) => ({
      ...row,
      violations: row.violations.map((violation) => ({ ...violation, scope: undefined })),
    }));
    const { container } = render(<ScopeMatrixCard results={defaultOnly} />);
    expect(container.firstChild).toBeNull();
  });

  it('caps at 7 columns even when the corpus has more', () => {
    const base = makeResults();
    const many: PolicyResult[] = Array.from({ length: 12 }, (_, i) => ({
      ...base[0]!,
      id: `m-${i}`,
      evaluated_at: new Date(2026, 4, i + 1).toISOString(),
    }));
    const { container } = render(<ScopeMatrixCard results={many} />);
    const headerCells = container.querySelectorAll('th[data-col-idx]');
    expect(headerCells.length).toBe(7);
  });
});
