import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CreditsHero } from '@/components/credits/credits-hero';

describe('CreditsHero balance slide (Plan 4 Inc 10 Task 6)', () => {
  it('available count carries data-motion-keyed="true" — re-mounts on value change', () => {
    render(<CreditsHero available={3} reserved={0} scans30d={0} />);
    const el = screen.getByTestId('credits-hero-available');
    expect(el.getAttribute('data-motion-keyed')).toBe('true');
  });

  it('rerender with new available value mounts a new node (different data-motion-key)', () => {
    const { rerender } = render(<CreditsHero available={3} reserved={0} scans30d={0} />);
    const first = screen.getByTestId('credits-hero-available').getAttribute('data-motion-key');
    rerender(<CreditsHero available={8} reserved={0} scans30d={0} />);
    const second = screen.getByTestId('credits-hero-available').getAttribute('data-motion-key');
    expect(first).not.toBe(second);
  });
});
