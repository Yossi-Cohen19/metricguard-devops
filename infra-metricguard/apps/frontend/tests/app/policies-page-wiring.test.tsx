// Plan 2 Inc 4 Task 4.8 — /policies page-wiring tests (RSC-aware).
//
// The page is a React Server Component that returns a Promise<JSX>. We mock
// every external boundary (api.ts, auth, demo-mode) so the page resolves to
// pure JSX in jsdom, then render and assert on the surfaced components.
//
// Two cases:
//   1) Empty results → PolicyEmptyState renders (starter YAML + Copy button).
//   2) Drift present → DriftRibbonWrapper, ScopeMatrixCard, PolicySourcePanel,
//      ViolationToFindingsBridge all render. Note: `fixturePolicyResultsWithDrift`
//      from src/lib/policies/fixtures.ts ships all rows with the SAME policy_hash
//      (deriveDrift returns []), so we synthesise a two-hash fixture inline so
//      the wrapper actually mounts the ribbon and the assertion is real.

import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PolicyResult } from '@/lib/policies/types';

const SAMPLE_BODY_A = `version: 1\nfail_on:\n  critical: 0\n`;
const SAMPLE_BODY_B = `version: 1\nfail_on:\n  critical: 5\n`;

const RESULTS_WITH_DRIFT: PolicyResult[] = [
  {
    id: 'pol-evt-001',
    report_id: 'rep-9001',
    org_id: 'org-demo',
    policy_hash: 'a3f1b9c2e5f60718293a4b5c6d7e8f90',
    passed: false,
    evaluated_at: '2026-06-28T10:14:22.000Z',
    repository: 'acme/payments-api',
    policy_body: SAMPLE_BODY_B,
    policy_body_format: 'yaml',
    violations: [
      {
        rule: 'cost.max_daily_usd',
        message: 'Projected daily metric cost exceeds budget',
        threshold: '$250.00',
        actual: '$412.80',
        scope: 'repository',
        finding_ids: ['fnd-1001', 'fnd-1002'],
      },
    ],
  },
  {
    id: 'pol-evt-002',
    report_id: 'rep-9002',
    org_id: 'org-demo',
    policy_hash: '7c0d44ab17e3990b4c6d7e8f9011223a',
    passed: true,
    evaluated_at: '2026-06-26T10:14:22.000Z',
    repository: 'acme/payments-api',
    policy_body: SAMPLE_BODY_A,
    policy_body_format: 'yaml',
    violations: [],
  },
];

// Boundary mocks. These must be declared before the page import.
vi.mock('@/lib/auth-helper', () => ({
  safeAuth: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/api', () => ({
  fetchPolicyResults: vi.fn(),
}));
vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn(),
}));
vi.mock('@/lib/demo-mode/get-demo-mode', () => ({
  getDemoMode: vi.fn().mockResolvedValue(false),
}));
// readDemoModeCookie is the underlying server action — get-demo-mode wraps it.
vi.mock('@/lib/demo-mode/actions', () => ({
  readDemoModeCookie: vi.fn().mockResolvedValue(false),
  setDemoMode: vi.fn(),
}));

import PoliciesPage from '@/app/(dashboard)/policies/page';
import { PoliciesHeader } from '@/app/(dashboard)/policies/_render';
import { fetchPolicyResults } from '@/lib/api';
import { getOrgLicenseKey } from '@/lib/api-server';

async function renderPage() {
  const ui = await PoliciesPage();
  render(ui);
}

describe('PoliciesPage (Inc 4 Task 4.8 wiring)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders PolicyEmptyState when there are zero policy results', async () => {
    vi.mocked(getOrgLicenseKey).mockResolvedValue('mg_test_123');
    vi.mocked(fetchPolicyResults).mockResolvedValue([]);

    await renderPage();

    // Starter-policy block from PolicyEmptyState.
    expect(screen.getByText(/arm the policy gate/i)).toBeInTheDocument();
    expect(screen.getByTestId('policy-starter-yaml')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy starter policy/i })).toBeInTheDocument();
  });

  it('renders DriftRibbonWrapper + ScopeMatrixCard + PolicySourcePanel + ViolationToFindingsBridge when drift exists', async () => {
    vi.mocked(getOrgLicenseKey).mockResolvedValue('mg_test_123');
    vi.mocked(fetchPolicyResults).mockResolvedValue(RESULTS_WITH_DRIFT);

    await renderPage();

    // PolicyDriftRibbon (mounted by DriftRibbonWrapper) — surfaces the repo
    // + a "View diff" button.
    expect(screen.getByRole('region', { name: /policy drift detected/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /view diff/i })).toBeInTheDocument();

    // ScopeMatrixCard renders a "Scope Matrix" header.
    expect(screen.getByText(/scope matrix/i)).toBeInTheDocument();

    // PolicySourcePanel collapses to a single trigger row with "Active policy".
    expect(screen.getByText(/active policy/i)).toBeInTheDocument();

    // ViolationToFindingsBridge surfaces a "View N findings" link with the
    // finding_ids count from the fixture (2).
    expect(screen.getByRole('link', { name: /view 2 findings/i })).toBeInTheDocument();
  });
});

// Plan 4 Phase 3 C-7 / Task 9.1 — Bold-Editorial "Policy as Code" eyebrow.
//
// Spec 2 §6.1 calls for a small uppercase eyebrow above the H1, the same
// editorial detail used on the marketing surfaces and the Findings page.
// Pre-fix the PoliciesHeader jumped straight to the Shield + H1 with no
// preamble — the page felt utility-app, not Bold-Editorial.
describe('PoliciesHeader Bold-Editorial eyebrow (Plan 4 Phase 3 C-7 / Task 9.1)', () => {
  it('renders "Policy as Code" eyebrow above the H1', () => {
    render(<PoliciesHeader />);
    const eyebrow = screen.getByText('Policy as Code');
    expect(eyebrow.tagName).toBe('P');
    expect(eyebrow).toHaveClass('uppercase');
    expect(eyebrow).toHaveClass('tracking-widest');
    const h1 = screen.getByRole('heading', { level: 1, name: /policy governance/i });
    // Eyebrow must precede H1 in document order.
    expect(eyebrow.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
