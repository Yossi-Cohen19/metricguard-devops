import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Hero } from '@/components/hero/hero';

vi.mock('@/lib/ticker/sse-client', () => ({
  createTickerClient: () => ({ start: () => {}, stop: () => {}, getLastBackoffMs: () => 0 }),
}));
vi.mock('gsap', () => ({
  default: {
    matchMedia: () => ({ add: (_q: string, _cb: () => void) => ({}), revert: () => {} }),
    timeline: () => ({ to: () => ({ repeat: () => ({}) }), fromTo: () => ({}) }),
    to: vi.fn(),
  },
}));

const happy = {
  variant: 'happy' as const,
  finding: {
    id: 'f_42',
    file: 'acme-platform/billing/handlers.go',
    line: 234,
    language: 'go',
    ruleId: 'MG-GO-SSA-PARAM',
    code: 'func handleCharge(user User) {\n  metrics.WithLabel("user_id", user.ID).Inc()\n}',
    dangerVar: 'user.ID',
    ssaTrace: 'user.ID → labels.user_id → [∞ cardinality]',
    monthlyCost: 8400,
    costMath: '~1.4M users × $0.006/series/mo = $8,400',
    vendor: 'Datadog',
  },
  totalFindings: 47,
  demoMode: false,
  initialAtRiskDollars: 12500,
};

describe('<Hero /> (Increment 5 wiring)', () => {
  beforeEach(() => { cleanup(); });

  it('renders the X-Ray panel and the money ticker side by side', () => {
    render(<Hero {...happy} />);
    expect(screen.getByTestId('hero-x-ray-panel')).toBeInTheDocument();
    expect(screen.getByTestId('hero-money-ticker')).toBeInTheDocument();
    expect(screen.getByTestId('hero-money-ticker-amount').textContent).toBe('$12,500');
  });

  it('still passes the Increment 4 happy-path assertions', () => {
    render(<Hero {...happy} />);
    expect(screen.getByText('MG-GO-SSA-PARAM')).toBeInTheDocument();
  });
});
