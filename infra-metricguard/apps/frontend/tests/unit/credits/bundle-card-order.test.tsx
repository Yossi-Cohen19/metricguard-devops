import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BundleLadder } from '@/components/credits/bundle-ladder';

describe('BundleCard render order (Plan 4 Inc 10 Task 1)', () => {
  it('savings ghost-line is rendered BEFORE the lead-price element on the 25-credit card', () => {
    render(<BundleLadder />);
    const savings = screen.getByTestId('bundle-card-25-savings');
    const price = screen.getByTestId('bundle-card-25-lead-price');
    expect(savings.compareDocumentPosition(price) & 4).toBe(4);
  });
  it('savings line uses ghost styling: text-[10px] uppercase tracking-wider text-muted-foreground', () => {
    render(<BundleLadder />);
    const savings = screen.getByTestId('bundle-card-25-savings');
    expect(savings.className).toMatch(/text-\[10px\]/);
    expect(savings.className).toMatch(/uppercase/);
    expect(savings.className).toMatch(/tracking-wider/);
    expect(savings.className).toMatch(/text-muted-foreground/);
  });
  it('25-credit card has exactly ONE savings-shaped line (USD ghost-line only, no duplicate %-chip below price)', () => {
    render(<BundleLadder />);
    const card = screen.getByTestId('bundle-card-25');
    const savingsLike = Array.from(card.querySelectorAll('*')).filter((el) =>
      /^Save [^a-z]/.test(el.textContent ?? '') && el.children.length === 0,
    );
    expect(savingsLike).toHaveLength(1);
  });
  it('single-credit card renders the baseline-pricing ghost-line', () => {
    render(<BundleLadder />);
    // 2026-06-29 caf378417 gave the demoted single-credit card a baseline
    // ghost-line so every card keeps the same vertical rhythm.
    expect(screen.getByTestId('bundle-card-1-savings').textContent).toMatch(/baseline single-credit pricing/i);
  });
});
