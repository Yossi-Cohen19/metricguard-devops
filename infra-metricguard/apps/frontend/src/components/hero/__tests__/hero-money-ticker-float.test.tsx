import { beforeAll, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Hero, type HeroFinding } from '@/components/hero/hero';

vi.mock('@/lib/ticker/sse-client', () => ({
  createTickerClient: () => ({ start: () => {}, stop: () => {} }),
}));

beforeAll(() => {
  if (typeof globalThis.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
});

const SAMPLE_FINDING: HeroFinding = {
  id: 'f_42',
  file: 'billing/handlers.go',
  line: 234,
  language: 'Go',
  ruleId: 'MG-GO-SSA-PARAM',
  code: 'metrics.With(user.ID)',
  dangerVar: 'user.ID',
  ssaTrace: 'user.ID → labels.user_id → [∞ cardinality]',
  monthlyCost: 8400,
  costMath: '~1.4M users × $0.006/series/mo',
  vendor: 'Datadog',
};

describe('Hero — Money Ticker floats as a top-right chip (Plan 4 Phase 1 Task 6.11)', () => {
  it('renders the Money Ticker chip with absolute top-3 right-3 positioning', () => {
    render(
      <Hero
        variant="happy"
        finding={SAMPLE_FINDING}
        totalFindings={1}
        demoMode={false}
        initialAtRiskDollars={47283}
      />,
    );
    const link = screen.getByTestId('hero-money-ticker-chip');
    expect(link.className).toMatch(/absolute/);
    expect(link.className).toMatch(/top-3/);
    expect(link.className).toMatch(/right-3/);
  });

  it('Money Ticker chip wraps a link to /findings?at_risk=true', () => {
    render(
      <Hero
        variant="happy"
        finding={SAMPLE_FINDING}
        totalFindings={1}
        demoMode={false}
        initialAtRiskDollars={47283}
      />,
    );
    const link = screen.getByTestId('hero-money-ticker-chip');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', '/findings?at_risk=true');
  });

  it('Money Ticker renders inside the hero-region article (single shared parent)', () => {
    render(
      <Hero
        variant="happy"
        finding={SAMPLE_FINDING}
        totalFindings={1}
        demoMode={false}
        initialAtRiskDollars={47283}
      />,
    );
    const chip = screen.getByTestId('hero-money-ticker-chip');
    const region = chip.closest('[data-testid="hero-region"]');
    expect(region).not.toBeNull();
  });

  it('Money Ticker chip renders the live dot indicator', () => {
    render(
      <Hero
        variant="happy"
        finding={SAMPLE_FINDING}
        totalFindings={1}
        demoMode={false}
        initialAtRiskDollars={47283}
      />,
    );
    expect(screen.getByTestId('hero-money-ticker-live-dot')).toBeInTheDocument();
  });
});
