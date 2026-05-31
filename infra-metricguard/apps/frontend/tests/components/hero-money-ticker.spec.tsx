import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroMoneyTicker } from '@/components/hero/hero-money-ticker.client';
import * as sseModule from '@/lib/ticker/sse-client';

describe('<HeroMoneyTicker />', () => {
  let started: boolean;
  let stopped: boolean;
  let pushTick: (atRiskDollars: number) => void = () => {};

  beforeEach(() => {
    started = false; stopped = false;
    vi.spyOn(sseModule, 'createTickerClient').mockImplementation((opts) => {
      pushTick = (n: number) => opts.onTick({ atRiskDollars: n, timestamp: Date.now(), eventId: '1' });
      return {
        start: () => { started = true; },
        stop: () => { stopped = true; },
        getLastBackoffMs: () => 0,
      };
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('renders the initial dollars prop formatted as $X,XXX', () => {
    render(<HeroMoneyTicker initialAtRiskDollars={12500} />);
    expect(screen.getByTestId('hero-money-ticker-amount').textContent).toBe('$12,500');
  });

  it('starts the SSE client on mount and stops it on unmount', () => {
    const { unmount } = render(<HeroMoneyTicker initialAtRiskDollars={0} />);
    expect(started).toBe(true);
    unmount();
    expect(stopped).toBe(true);
  });

  it('updates the rendered amount when a tick arrives', async () => {
    render(<HeroMoneyTicker initialAtRiskDollars={0} />);
    await act(async () => { pushTick(98765); });
    expect(screen.getByTestId('hero-money-ticker-amount').textContent).toBe('$98,765');
  });

  it('wraps the dollars in a span with the mg-danger-glow utility (cinematic-D accent)', () => {
    render(<HeroMoneyTicker initialAtRiskDollars={1} />);
    const amount = screen.getByTestId('hero-money-ticker-amount');
    expect(amount.className).toMatch(/mg-danger-glow/);
  });

  it('renders an aria-live polite live-dot that announces "streaming"', () => {
    render(<HeroMoneyTicker initialAtRiskDollars={1} />);
    const dot = screen.getByTestId('hero-money-ticker-live-dot');
    expect(dot).toBeInTheDocument();
    const status = screen.getByRole('status', { name: /live ticker streaming/i });
    expect(status).toBeInTheDocument();
  });
});
