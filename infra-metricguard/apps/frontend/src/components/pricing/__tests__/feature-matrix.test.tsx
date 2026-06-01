import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FeatureMatrix } from '../feature-matrix';
import { TIER_FEATURES, TIER_GROUPS } from '@/lib/marketing/tier-features';

describe('<FeatureMatrix />', () => {
  it('renders 4 column headers: Feature / PAYG / Enterprise / OSS CLI', () => {
    render(<FeatureMatrix />);
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent?.trim());
    expect(headers).toEqual(['Feature', 'Pay as you go', 'Enterprise', 'Open Source CLI']);
  });

  it('renders every group heading from TIER_GROUPS', () => {
    render(<FeatureMatrix />);
    for (const group of TIER_GROUPS) {
      expect(screen.getByText(group.label)).toBeInTheDocument();
    }
  });

  it('renders one data row per TIER_FEATURES entry', () => {
    render(<FeatureMatrix />);
    for (const row of TIER_FEATURES) {
      expect(screen.getByTestId(`matrix-row-${row.id}`)).toBeInTheDocument();
    }
  });

  it('boolean cells render a check or a dash (no raw "true"/"false" strings)', () => {
    render(<FeatureMatrix />);
    expect(screen.queryByText('true')).toBeNull();
    expect(screen.queryByText('false')).toBeNull();
  });

  it('the stacked mobile variant is rendered with a separate test id, visible only on <sm', () => {
    render(<FeatureMatrix />);
    const stacked = screen.getByTestId('matrix-stacked-mobile');
    expect(stacked.className).toMatch(/sm:hidden/);
    const table = screen.getByTestId('matrix-table-desktop');
    expect(table.className).toMatch(/hidden\s+sm:/);
  });
});
