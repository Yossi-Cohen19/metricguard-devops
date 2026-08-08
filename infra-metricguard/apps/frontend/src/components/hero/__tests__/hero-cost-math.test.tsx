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

// Cost-math line:
//  - text-sm (was text-xs)
//  - formula wording comes from impact provenance
//  - hidden entirely when monthlyCost === 0.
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
    costWithheld: false,
    costMath,
    vendor: 'Prometheus',
  };
}

describe('<Hero/> cost-math line (Task 6.12 — GAP 13)', () => {
  it('renders the cost math at text-sm and uses formula wording', () => {
    const finding = makeFinding(
      650,
      '100,000 values x $0.0065/series/mo = $650/mo',
    );
    render(
      <Hero
        variant="happy"
        finding={finding}
        totalFindings={1}
      />,
    );
    const node = screen.getByTestId('hero-cost-math');
    expect(node).toBeInTheDocument();
    expect(node.className).toMatch(/text-sm/);
    expect(node.textContent).toMatch(/100,000 values x \$0\.0065\/series\/mo = \$650\/mo/);
  });

  it('hides the cost-math line entirely when monthlyCost is 0', () => {
    const finding = makeFinding(
      0,
      '0 values x $0.0065/series/mo = $0/mo',
    );
    render(
      <Hero
        variant="happy"
        finding={finding}
        totalFindings={1}
      />,
    );
    expect(screen.queryByTestId('hero-cost-math')).toBeNull();
  });

  it('renders withheld stale numeric cost as unavailable and suppresses cost math', () => {
    const finding = { ...makeFinding(650, 'must not render'), costWithheld: true };
    render(<Hero variant="happy" finding={finding} totalFindings={1} />);

    expect(screen.getByTestId('hero-cost-unavailable')).toHaveTextContent('— estimate withheld');
    expect(screen.queryByLabelText(/650 dollars/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('hero-cost-math')).not.toBeInTheDocument();
  });
});
