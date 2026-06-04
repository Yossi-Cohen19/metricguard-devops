// Plan 4 Phase 3 Inc 5 Task 5.3 (GAP 9) — top-right floating money chip on the
// landing hero, with SSE wiring + useDeferredValue, formatted via the
// canonical currency helper.
//
// Delta over Inc 1 Task 1.8 (static chip): keeps the chip frame + position
// but swaps the static text for the live `HeroMoneyTicker` (already
// SSE-wired via `createTickerClient`). The chip frame still satisfies the
// pre-existing `[data-testid="hero-money-chip"]` selector used by
// `hero-money-chip.test.tsx`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroMoneyTickerChip } from '@/components/hero/hero-money-ticker.client';
import * as sseModule from '@/lib/ticker/sse-client';

describe('<HeroMoneyTickerChip /> (Plan 4 Phase 3 Inc 5 Task 5.3 — GAP 9)', () => {
  beforeEach(() => {
    vi.spyOn(sseModule, 'createTickerClient').mockImplementation(() => ({
      start: () => {},
      stop: () => {},
      getLastBackoffMs: () => 0,
    }));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('renders chip frame at top-right with live-dot, "at risk" prefix, USD-formatted amount, up-arrow', () => {
    render(<HeroMoneyTickerChip initialAtRiskDollars={47283} />);
    const chip = screen.getByTestId('hero-money-chip');
    expect(chip).toBeVisible();
    // Lives inside the chip frame.
    expect(chip.querySelector('[data-testid="hero-money-ticker-live-dot"]')).not.toBeNull();
    expect(chip).toHaveTextContent(/at risk/i);
    expect(chip).toHaveTextContent('$47,283');
    expect(chip).toHaveTextContent('↑');
  });

  it('positions absolute top-right of its parent (top-4 right-4 absolute z-10)', () => {
    render(<HeroMoneyTickerChip initialAtRiskDollars={47283} />);
    const chip = screen.getByTestId('hero-money-chip');
    expect(chip.className).toMatch(/absolute/);
    expect(chip.className).toMatch(/top-4/);
    expect(chip.className).toMatch(/right-4/);
    expect(chip.className).toMatch(/z-10/);
  });

  it('formats currency through the canonical helper (no raw $N literal)', () => {
    render(<HeroMoneyTickerChip initialAtRiskDollars={1_400_000} />);
    expect(screen.getByTestId('hero-money-chip')).toHaveTextContent('$1,400,000');
  });
});
