import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CreditsHero } from '@/components/credits/credits-hero';

describe('CreditsHero empty-state runway (Plan 4 Inc 10 Task 5)', () => {
  it('renders an empty-state helper when scans30d=0 (no runway computable)', () => {
    render(<CreditsHero available={3} reserved={0} scans30d={0} />);
    const helper = screen.getByTestId('credits-hero-empty-runway');
    expect(helper.textContent).toMatch(/run your first scan to see your runway estimate/i);
  });

  it('does NOT render the empty-state helper when scans30d > 0 (real runway shows instead)', () => {
    render(<CreditsHero available={30} reserved={0} scans30d={14} />);
    expect(screen.queryByTestId('credits-hero-empty-runway')).toBeNull();
    expect(screen.getByTestId('credits-hero-runway')).toBeTruthy();
  });
});
