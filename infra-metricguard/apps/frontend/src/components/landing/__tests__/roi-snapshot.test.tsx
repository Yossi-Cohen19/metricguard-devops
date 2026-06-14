import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';

// Animation path: motion/react's useReducedMotion returns false so useCountUp
// runs its rAF loop. animated-numeral.test.tsx establishes this pattern.
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return { ...actual, useReducedMotion: () => false };
});

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', () => ({
  emitMarketingEvent: (...args: unknown[]) => emitSpy(...args),
}));

import { RoiSnapshot } from '../roi-snapshot.client';
import { ROI_SNAPSHOT_DEFAULTS, estimateMonthlySavings } from '@/lib/marketing/roi';

const FINAL_DEFAULT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
}).format(estimateMonthlySavings(ROI_SNAPSHOT_DEFAULTS));

function setSearch(search: string) {
  // Only what useSnapshotMode reads. window.location is non-configurable on
  // some jsdom builds — defineProperty with a clone works in our setup.
  const url = new URL(`http://localhost/${search}`);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, search: url.search },
  });
}

describe('RoiSnapshot — count-up motion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    emitSpy.mockReset();
    setSearch('');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders an intermediate (non-final) currency at mount when snapshot mode is OFF', () => {
    render(<RoiSnapshot />);
    const output = screen.getByTestId('roi-savings-output');
    // useCountUp starts at 0; the first synchronous render before any rAF tick
    // shows $0 (or a low intermediate). Final default value is $3,600.
    expect(output.textContent).not.toBe(FINAL_DEFAULT);
  });

  it('renders the final currency at FIRST PAINT when ?snapshot=true (no effect flush)', () => {
    setSearch('?snapshot=true');
    const { container } = render(<RoiSnapshot />);
    // No act() flush, no advanceTimersByTime. useSyncExternalStore reads the
    // URL synchronously during the first render, so the output text must already
    // be the final value before any effect, rAF, or timer fires. This is the
    // contract the Codex M1B follow-up specifically asked for.
    const output = container.querySelector('[data-testid="roi-savings-output"]');
    expect(output?.textContent).toBe(FINAL_DEFAULT);
  });

  it('renders the final currency synchronously when ?snapshot=true (with effect flush — regression pin for the prior bug)', () => {
    setSearch('?snapshot=true');
    render(<RoiSnapshot />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const output = screen.getByTestId('roi-savings-output');
    expect(output.textContent).toBe(FINAL_DEFAULT);
  });

  it('preserves aria-live="polite" on the testid span', () => {
    render(<RoiSnapshot />);
    const output = screen.getByTestId('roi-savings-output');
    expect(output.getAttribute('aria-live')).toBe('polite');
  });
});

describe('RoiSnapshot — density strip', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    emitSpy.mockReset();
    setSearch('');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders bars within [8, 48] inclusive', () => {
    render(<RoiSnapshot />);
    const strip = screen.getByTestId('roi-density-strip');
    const bars = strip.querySelectorAll('span');
    expect(bars.length).toBeGreaterThanOrEqual(8);
    expect(bars.length).toBeLessThanOrEqual(48);
  });

  it('renders services=40 default as 40 bars (within [8, 48])', () => {
    render(<RoiSnapshot />);
    const strip = screen.getByTestId('roi-density-strip');
    const bars = strip.querySelectorAll('span');
    // Default services = 40 → clamp(8, 40, 48) = 40.
    expect(bars.length).toBe(40);
  });

  it('clamps very low services to floor of 8 bars', () => {
    render(<RoiSnapshot defaults={{ currentSpendUSD: 20_000, services: 1 }} />);
    const strip = screen.getByTestId('roi-density-strip');
    expect(strip.querySelectorAll('span').length).toBe(8);
  });

  it('clamps very high services to ceiling of 48 bars', () => {
    render(<RoiSnapshot defaults={{ currentSpendUSD: 20_000, services: 500 }} />);
    const strip = screen.getByTestId('roi-density-strip');
    expect(strip.querySelectorAll('span').length).toBe(48);
  });
});

describe('RoiSnapshot — analytics + 120ms debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    emitSpy.mockReset();
    setSearch('');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does NOT emit before the 120ms debounce elapses', () => {
    render(<RoiSnapshot />);
    const servicesThumb = screen.getByRole('slider', { name: /# services/i });
    fireEvent.keyDown(servicesThumb, { key: 'ArrowRight' });
    act(() => {
      vi.advanceTimersByTime(100); // < 120ms
    });
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('emits roi_snapshot_input_change with the right field key after the 120ms debounce', () => {
    render(<RoiSnapshot />);
    const servicesThumb = screen.getByRole('slider', { name: /# services/i });
    fireEvent.keyDown(servicesThumb, { key: 'ArrowRight' });
    act(() => {
      vi.advanceTimersByTime(150); // > 120ms
    });
    expect(emitSpy).toHaveBeenCalledWith('roi_snapshot_input_change', {
      input: 'services',
      value: expect.any(Number),
    });
  });
});
