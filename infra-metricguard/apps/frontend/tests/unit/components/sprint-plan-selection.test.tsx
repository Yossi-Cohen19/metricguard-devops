import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SprintPlan } from '@/components/dashboard/sprint-plan';
import type { FindingSummary } from '@/lib/api';

function f(id: string, partial: Partial<FindingSummary>): FindingSummary {
  return {
    id,
    rule_id: 'MG-TEST-001',
    severity: 'high',
    message: '',
    repository: 'acme/api',
    file_path: 'src/handler.go',
    confidence: 1,
    estimated_monthly_cost: 100,
    cost_withheld: false,
    status: 'open',
    owner: 'core',
    fingerprint: id,
    category: 'cardinality',
    created_at: '2026-01-01T00:00:00Z',
    fix_effort: 'SIMPLE',
    estimated_fix_minutes: 15,
    ...partial,
  };
}

const FINDINGS: FindingSummary[] = [
  f('a', { rule_id: 'MG-TEST-001', file_path: 'src/a.go', estimated_monthly_cost: 400, estimated_fix_minutes: 5,  fix_effort: 'TRIVIAL', severity: 'critical' }),
  f('b', { rule_id: 'MG-TEST-002', file_path: 'src/b.go', estimated_monthly_cost: 800, estimated_fix_minutes: 30, fix_effort: 'SIMPLE',  severity: 'high' }),
  f('c', { rule_id: 'MG-TEST-003', file_path: 'src/c.go', estimated_monthly_cost: 100, estimated_fix_minutes: 240, fix_effort: 'COMPLEX', severity: 'low' }),
];

describe('<SprintPlan /> — sprint selection wiring', () => {
  it('renders one Add-to-sprint checkbox per open issue, all unchecked by default', () => {
    render(<SprintPlan findings={FINDINGS} />);
    const boxes = screen.getAllByRole('checkbox', { name: /add to sprint/i });
    expect(boxes).toHaveLength(3);
    for (const b of boxes) expect(b).toHaveAttribute('aria-checked', 'false');
  });

  it('renders the SprintCapacityPanel as a sibling column', () => {
    render(<SprintPlan findings={FINDINGS} />);
    expect(screen.getByLabelText(/sprint plan capacity/i)).toBeInTheDocument();
    // Selected = 0 / $0 / 0m on first paint
    expect(screen.getByTestId('sprint-capacity-selected-time')).toHaveTextContent('0m');
    expect(screen.getByTestId('sprint-capacity-selected-savings')).toHaveTextContent('$0/mo');
  });

  it('checking an issue row adds its cost + minutes to the panel roll-up', async () => {
    const user = userEvent.setup();
    render(<SprintPlan findings={FINDINGS} />);

    const rowB = screen.getByTestId('sprint-row-b');
    await user.click(within(rowB).getByRole('checkbox', { name: /add to sprint/i }));

    expect(screen.getByTestId('sprint-capacity-selected-time')).toHaveTextContent('30m');
    expect(screen.getByTestId('sprint-capacity-selected-savings')).toHaveTextContent('$800/mo');
  });

  it('unchecking a row removes it from the roll-up', async () => {
    const user = userEvent.setup();
    render(<SprintPlan findings={FINDINGS} />);

    const rowA = screen.getByTestId('sprint-row-a');
    const rowB = screen.getByTestId('sprint-row-b');
    const cbA = within(rowA).getByRole('checkbox', { name: /add to sprint/i });
    const cbB = within(rowB).getByRole('checkbox', { name: /add to sprint/i });

    await user.click(cbA);
    await user.click(cbB);
    expect(screen.getByTestId('sprint-capacity-selected-time')).toHaveTextContent('35m');

    await user.click(cbB);
    expect(screen.getByTestId('sprint-capacity-selected-time')).toHaveTextContent('5m');
    expect(screen.getByTestId('sprint-capacity-selected-savings')).toHaveTextContent('$400/mo');
  });
});
