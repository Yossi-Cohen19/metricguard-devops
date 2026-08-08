import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuickWins, type QuickWin } from '@/components/quick-wins/quick-wins';

describe('QuickWins', () => {
  const rows: QuickWin[] = [
    { id: 'q1', ruleId: 'MG-GO-067', title: 'Unbounded tenant_id label', savedPerMo: 18000, costWithheld: false, effort: 'Low', findingId: 'f1' },
    { id: 'q2', ruleId: 'MG-PY-DFA-004', title: 'Cross-module user_id taint', savedPerMo: 9500, costWithheld: false, effort: 'Med', findingId: 'f2' },
    { id: 'q3', ruleId: 'MG-TS-AUTH', title: 'Per-request session_id', savedPerMo: 5200, costWithheld: false, effort: 'High', findingId: 'f3' },
  ];

  it('orders rows by ROI (savings ÷ effort weight) and assigns #N ranks', () => {
    render(<QuickWins items={rows} />);
    const lis = screen.getAllByRole('listitem');
    expect(within(lis[0]).getByText('#1')).toBeInTheDocument();
    expect(within(lis[0]).getByText(/MG-GO-067/)).toBeInTheDocument();
    expect(within(lis[1]).getByText('#2')).toBeInTheDocument();
    expect(within(lis[2]).getByText('#3')).toBeInTheDocument();
  });

  it('renders an Open button per row linking to the finding', () => {
    render(<QuickWins items={rows} />);
    const open = screen.getAllByRole('link', { name: /open/i });
    expect(open).toHaveLength(3);
    expect(open[0]).toHaveAttribute('href', '/findings/f1');
  });

  it('renders a Canva share button per row', () => {
    render(<QuickWins items={rows} />);
    const share = screen.getAllByRole('button', { name: /share to canva/i });
    expect(share).toHaveLength(3);
  });

  it('renders withheld cost as unavailable and disables its Canva claim', () => {
    render(<QuickWins items={[{ ...rows[0]!, savedPerMo: 999, costWithheld: true }]} />);
    expect(screen.getByText('— estimate withheld')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /share to canva/i })).toBeDisabled();
  });
});
