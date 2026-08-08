import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TopOfBacklogRail } from '@/components/findings/top-of-backlog-rail';
import type { FindingSummary } from '@/lib/api';

function f(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'x', rule_id: 'MG-GO-001', severity: 'high', message: '',
    repository: 'r', file_path: 'f', confidence: 0.9,
    estimated_monthly_cost: 0, cost_withheld: false, status: 'open', owner: '',
    fingerprint: 'fp', category: '', created_at: '2026-05-01',
    ...partial,
  };
}

const FINDINGS: FindingSummary[] = [
  f({ id: 'a', rule_id: 'MG-GO-067', repository: 'cortex', estimated_monthly_cost: 400, estimated_fix_minutes: 5 }),
  f({ id: 'b', rule_id: 'MG-PY-001', repository: 'mimir', estimated_monthly_cost: 2000, estimated_fix_minutes: 1440 }),
  f({ id: 'c', rule_id: 'MG-TS-007', repository: 'grafana', estimated_monthly_cost: 1500, estimated_fix_minutes: 15 }),
  f({ id: 'd', rule_id: 'MG-CS-002', repository: 'loki', estimated_monthly_cost: 600, estimated_fix_minutes: 60 }),
];

describe('TopOfBacklogRail', () => {
  it('renders exactly 3 cards in fix-ROI desc order', () => {
    render(<TopOfBacklogRail findings={FINDINGS} />);
    const cards = screen.getAllByTestId('top-of-backlog-card');
    expect(cards).toHaveLength(3);
    // a: 400/5=80, c: 1500/15=100, d: 600/60=10, b: 2000/1440≈1.39
    // desc: c (100), a (80), d (10)
    expect(cards[0]).toHaveTextContent('grafana');
    expect(cards[1]).toHaveTextContent('cortex');
    expect(cards[2]).toHaveTextContent('loki');
  });

  it('renders nothing (no rail) when findings list is empty', () => {
    const { container } = render(<TopOfBacklogRail findings={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders < 3 cards if fewer than 3 findings present (no padding placeholders)', () => {
    render(<TopOfBacklogRail findings={FINDINGS.slice(0, 2)} />);
    expect(screen.getAllByTestId('top-of-backlog-card')).toHaveLength(2);
  });

  it('each card surfaces rule_id, repository, $/mo, ~Nm, and an Open CTA pointing to /findings/[id]', () => {
    render(<TopOfBacklogRail findings={FINDINGS} />);
    const first = screen.getAllByTestId('top-of-backlog-card')[0];
    expect(first).toHaveTextContent('MG-TS-007');
    expect(first).toHaveTextContent('grafana');
    expect(first).toHaveTextContent('$1,500');
    expect(first).toHaveTextContent('15m');
    const cta = first.querySelector('a[href="/findings/c"]');
    expect(cta).not.toBeNull();
    expect(cta?.textContent).toMatch(/open/i);
  });
});
