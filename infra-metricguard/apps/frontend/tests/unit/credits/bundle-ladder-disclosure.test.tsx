import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BundleLadder } from '@/components/credits/bundle-ladder';

describe('BundleLadder disclosure (Plan 4 Inc 10 Task 8)', () => {
  it('section header contains only the H2; no "Credits never expire" sibling', () => {
    render(<BundleLadder />);
    const heading = screen.getByRole('heading', { level: 2, name: /buy credits/i });
    const headerRow = heading.parentElement!;
    // Header row should NOT contain the tagline
    expect(within(headerRow as HTMLElement).queryByText(/credits never expire/i)).toBeNull();
  });

  it('combined disclosure line below the grid contains BOTH credit-meaning + never-expire copy', () => {
    render(<BundleLadder />);
    const disclosure = screen.getByTestId('bundle-ladder-disclosure');
    expect(disclosure.textContent).toMatch(/1 credit = 1 full scan/i);
    expect(disclosure.textContent).toMatch(/credits never expire/i);
  });

  it('the "Credits never expire" string appears EXACTLY ONCE on the page', () => {
    render(<BundleLadder />);
    const matches = screen.getAllByText(/credits never expire/i);
    expect(matches).toHaveLength(1);
  });
});
