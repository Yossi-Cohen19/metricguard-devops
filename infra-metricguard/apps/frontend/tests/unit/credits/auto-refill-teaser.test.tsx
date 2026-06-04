import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AutoRefillToggle } from '@/components/credits/auto-refill-toggle.client';
import type { AutoRefillState } from '@/lib/credits/fixtures';

const INITIAL: AutoRefillState = { enabled: false, threshold_credits: 5, payment_method_last4: null };

describe('AutoRefillToggle teaser (Plan 4 Inc 10 Task 7)', () => {
  it('renders a muted teaser card when hasPriorPurchase=false', () => {
    render(<AutoRefillToggle initial={INITIAL} hasPriorPurchase={false} />);
    const teaser = screen.getByTestId('auto-refill-teaser');
    expect(teaser.textContent).toMatch(/auto-refill available after your first purchase/i);
  });

  it('teaser does NOT render the Switch (no functional control until enabled)', () => {
    render(<AutoRefillToggle initial={INITIAL} hasPriorPurchase={false} />);
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('with hasPriorPurchase=true the full toggle renders (no teaser testid)', () => {
    render(<AutoRefillToggle initial={INITIAL} hasPriorPurchase={true} />);
    expect(screen.queryByTestId('auto-refill-teaser')).toBeNull();
    expect(screen.getByRole('switch')).toBeTruthy();
  });
});
