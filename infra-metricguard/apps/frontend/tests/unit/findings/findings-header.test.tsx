import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FindingsHeader } from '@/components/findings/findings-header';
import type { FindingSummary } from '@/lib/api';

function f(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'x',
    rule_id: 'MG-GO-001',
    severity: 'high',
    message: '',
    repository: 'r',
    file_path: 'f',
    confidence: 0.9,
    estimated_monthly_cost: 0,
    cost_withheld: false,
    status: 'open',
    owner: '',
    fingerprint: 'fp',
    category: '',
    created_at: '2026-05-01',
    ...partial,
  };
}

describe('FindingsHeader', () => {
  it('renders H1 and subtitle on the empty (no-findings-prop) branch', () => {
    render(<FindingsHeader />);
    expect(
      screen.getByRole('heading', { level: 1, name: /findings/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/SARIF findings enriched with DFA engine confidence/i),
    ).toBeInTheDocument();
    // Meta line MUST NOT render when findings prop is absent.
    expect(screen.queryByTestId('findings-header-meta')).toBeNull();
  });

  it('renders the meta line with issue and line counts plus $X/mo at risk', () => {
    const findings: FindingSummary[] = [
      f({ id: 'a', rule_id: 'MG-GO-001', file_path: 'a.go', estimated_monthly_cost: 400 }),
      f({ id: 'b', rule_id: 'MG-PY-001', file_path: 'b.py', estimated_monthly_cost: 2000 }),
      f({ id: 'c', rule_id: 'MG-PY-001', file_path: 'b.py', start_line: 44, estimated_monthly_cost: 1500 }),
    ];
    render(<FindingsHeader findings={findings} />);
    const meta = screen.getByTestId('findings-header-meta');
    expect(meta).toHaveTextContent('2 open issues');
    expect(meta).toHaveTextContent('3 lines');
    expect(meta).toHaveTextContent('$3,900/mo at risk');
  });

  it('renders "0 open · $0/mo at risk" when findings array is empty', () => {
    render(<FindingsHeader findings={[]} />);
    const meta = screen.getByTestId('findings-header-meta');
    expect(meta).toHaveTextContent('0 open issues');
    expect(meta).toHaveTextContent('0 lines');
    expect(meta).toHaveTextContent('$0/mo at risk');
  });

  it('applies --mg-danger color to the dollar amount when total > 0', () => {
    const findings: FindingSummary[] = [f({ id: 'a', estimated_monthly_cost: 500 })];
    render(<FindingsHeader findings={findings} />);
    const dollars = screen.getByTestId('findings-header-meta-dollars');
    expect(dollars).toBeInTheDocument();
    // Component uses inline style with var(--mg-danger).
    expect(dollars.getAttribute('style') || '').toMatch(/var\(--mg-danger\)/);
  });

  it('uses muted color (not --mg-danger) on the dollar amount when total is 0', () => {
    render(<FindingsHeader findings={[]} />);
    const dollars = screen.getByTestId('findings-header-meta-dollars');
    expect(dollars).toBeInTheDocument();
    expect(dollars.getAttribute('style') || '').not.toMatch(/var\(--mg-danger\)/);
  });
});
