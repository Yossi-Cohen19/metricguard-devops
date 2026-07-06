import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return { ...actual, useReducedMotion: () => false };
});

import { AnimatedNumeral } from '../animated-numeral.client';

describe('AnimatedNumeral — count-up via lib/motion.ts springs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts at 0 on mount and animates to target', () => {
    render(<AnimatedNumeral value={49000} prefix="$" durationMs={1200} />);
    const el = screen.getByTestId('animated-numeral');
    expect(el.textContent).toBe('$0');
    act(() => {
      vi.advanceTimersByTime(1300);
    });
    expect(el.textContent).toBe('$49,000');
  });

  it('renders aria-label with the final formatted value (a11y)', () => {
    render(
      <AnimatedNumeral
        value={999}
        prefix="$"
        durationMs={1200}
        ariaLabel="Monthly recurring revenue: $750"
      />,
    );
    expect(screen.getByTestId('animated-numeral').getAttribute('aria-label')).toBe(
      'Monthly recurring revenue: $750',
    );
  });
});

describe('AnimatedNumeral — prefers-reduced-motion gate', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('respects prefers-reduced-motion (skip animation, render final immediately)', async () => {
    vi.doMock('motion/react', async () => {
      const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
      return { ...actual, useReducedMotion: () => true };
    });
    const { AnimatedNumeral: Reduced } = await import('../animated-numeral.client');
    render(<Reduced value={49000} prefix="$" durationMs={1200} />);
    expect(screen.getByTestId('animated-numeral').textContent).toBe('$49,000');
  });
});
