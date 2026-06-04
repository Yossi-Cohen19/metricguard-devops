import { describe, it, expect, beforeAll, vi } from 'vitest';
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

// Plan 4 Phase 3 Inc 6 Task 6.12 (GAP 13) — cost-math line:
//  - text-sm (was text-xs)
//  - "users" wording (was "series") — CFO credibility, while the math
//    underneath still uses series at $0.006/series/mo.
//  - hidden entirely when monthlyCost === 0 (no "0.0M users × $0.006 = $0").
function makeFinding(monthlyCost: number, costMath: string): HeroFinding {
  return {
    id: 'f_42',
    file: 'billing/handlers.go',
    line: 234,
    language: 'go',
    ruleId: 'MG-GO-SSA-PARAM',
    code: 'metrics.With(user.ID)',
    dangerVar: 'user.ID',
    ssaTrace: 'user.ID → labels.user_id → [∞ cardinality]',
    monthlyCost,
    costMath,
    vendor: 'Datadog',
  };
}

describe('<Hero/> cost-math line (Task 6.12 — GAP 13)', () => {
  it('renders the cost math at text-sm and uses "users" wording', () => {
    const finding = makeFinding(
      8400,
      '~1.4M users × $0.006/series/mo = $8,400',
    );
    render(
      <Hero
        variant="happy"
        finding={finding}
        totalFindings={1}
        demoMode={false}
      />,
    );
    const node = screen.getByTestId('hero-cost-math');
    expect(node).toBeInTheDocument();
    expect(node.className).toMatch(/text-sm/);
    expect(node.textContent).toMatch(/~1\.4M users × \$0\.006\/series\/mo = \$8,400/);
  });

  it('hides the cost-math line entirely when monthlyCost is 0', () => {
    const finding = makeFinding(
      0,
      '~0.0M users × $0.006/series/mo = $0',
    );
    render(
      <Hero
        variant="happy"
        finding={finding}
        totalFindings={1}
        demoMode={false}
      />,
    );
    expect(screen.queryByTestId('hero-cost-math')).toBeNull();
  });
});
