import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroCostPanel } from '@/components/landing/hero-cost-panel.client';

function setReducedMotion(value: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('reduce') && value,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

beforeEach(() => {
  cleanup();
  setReducedMotion(false);
});

describe('<HeroCostPanel /> (Plan 4 Phase 1 Task 5.1 — cinematic-D dollar)', () => {
  it('renders the formatted dollar amount with the display class', () => {
    render(<HeroCostPanel amount={47000} />);
    const dollar = screen.getByTestId('hero-cost-amount');
    expect(dollar).toHaveTextContent('$47,000');
    expect(dollar.className).toMatch(/hero-cost-amount--display/);
  });

  it('applies the canonical hero-dollar-glow-fire class on mount (no reduced motion)', () => {
    render(<HeroCostPanel amount={47000} />);
    const dollar = screen.getByTestId('hero-cost-amount');
    expect(dollar.className).toMatch(/hero-dollar-glow-fire/);
    expect(document.querySelectorAll('.hero-dollar-glow-fire').length).toBe(1);
  });

  it('drops the glow class when prefers-reduced-motion is reduce', () => {
    setReducedMotion(true);
    render(<HeroCostPanel amount={47000} />);
    const dollar = screen.getByTestId('hero-cost-amount');
    expect(dollar.className).not.toMatch(/hero-dollar-glow-fire/);
  });

  it('renders an ESTIMATED COST eyebrow and per-month sub-label', () => {
    render(<HeroCostPanel amount={47000} />);
    expect(screen.getByText(/estimated cost/i)).toBeInTheDocument();
    expect(screen.getByText(/per month/i)).toBeInTheDocument();
  });

  // Plan 4 Phase 3 Inc 5 Task 5.4 (GAP 8) — cost-math line under the dollar amount.
  it('renders the cost-math line "~1.4M users × $0.006/series/mo = $8,400" when math prop supplied', () => {
    render(<HeroCostPanel amount={47000} math={{ users: 1_400_000, perSeries: 0.006, total: 8400 }} />);
    const math = screen.getByTestId('hero-cost-math');
    expect(math).toBeVisible();
    expect(math.textContent).toContain('1.4M users');
    // U+00D7 multiplication sign — typographic correctness vs ASCII 'x'.
    expect(math.textContent).toContain('×');
    expect(math.textContent).toContain('$0.006/series/mo');
    expect(math.textContent).toContain('$8,400');
    expect(math.className).toMatch(/font-mono/);
  });

  it('omits the cost-math line when math prop is not supplied', () => {
    render(<HeroCostPanel amount={47000} />);
    expect(screen.queryByTestId('hero-cost-math')).toBeNull();
  });
});
