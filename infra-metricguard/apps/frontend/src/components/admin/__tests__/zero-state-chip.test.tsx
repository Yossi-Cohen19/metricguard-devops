import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ZeroStateChip } from '../zero-state-chip';
import { AdminKPI } from '../admin-kpi';
import { UserPlus } from 'lucide-react';

describe('ZeroStateChip — intentional zero-state empathy (GAP 6)', () => {
  it('renders the contextual label with muted styling', () => {
    render(<ZeroStateChip label="Last signup: 4 days ago" />);
    const chip = screen.getByTestId('zero-state-chip');
    expect(chip.textContent).toBe('Last signup: 4 days ago');
    expect(chip.className).toMatch(/text-muted-foreground/);
  });
});

describe('AdminKPI — zeroState prop (GAP 6)', () => {
  it('greys the numeral when value === 0 and zeroState is set', () => {
    render(
      <AdminKPI
        title="New Orgs (7d)"
        value="0"
        icon={UserPlus}
        zeroState={{ label: 'Last signup: 4 days ago' }}
      />,
    );
    const numeral = screen.getByTestId('admin-kpi-value');
    expect(numeral.className).toMatch(/text-muted-foreground/);
    expect(screen.getByTestId('zero-state-chip')).toBeTruthy();
  });

  it('does NOT grey the numeral when value !== 0', () => {
    render(
      <AdminKPI
        title="New Orgs (7d)"
        value="3"
        icon={UserPlus}
        zeroState={{ label: 'unused' }}
      />,
    );
    expect(screen.getByTestId('admin-kpi-value').className).not.toMatch(
      /text-muted-foreground/,
    );
    expect(screen.queryByTestId('zero-state-chip')).toBeNull();
  });
});
