import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RoiCalculator } from '@/components/pricing/roi-calculator.client';

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});

describe('<RoiCalculator>', () => {
  beforeEach(() => emitSpy.mockReset());

  it('renders three sliders with correct ranges and ARIA labels', () => {
    render(<RoiCalculator />);
    expect(screen.getByRole('slider', { name: /repos/i })).toHaveAttribute('aria-valuemin', '1');
    expect(screen.getByRole('slider', { name: /repos/i })).toHaveAttribute('aria-valuemax', '500');
    expect(screen.getByRole('slider', { name: /scans per pr/i })).toHaveAttribute('aria-valuemax', '20');
    expect(screen.getByRole('slider', { name: /engineers/i })).toHaveAttribute('aria-valuemax', '200');
  });

  it('explicit-zero initial opts out of the default-pose cinematic moment → no glow', () => {
    // Default pose now crosses break-even on first paint (Spec §5.3 cinematic moment —
    // see roi-calculator-default-pose.test.tsx). Hosts that need an unanimated
    // first-paint can opt out by passing explicit zeros; rawPayg goes to 0 < $999
    // so crossed=false and the rationed glow stays dark.
    render(<RoiCalculator initial={{ repos: 0, scansPerPR: 0, engineers: 0 }} />);
    const enterprise = screen.getByTestId('roi-enterprise-card');
    expect(enterprise).not.toHaveClass('roi-breakeven-glow');
    expect(screen.queryByRole('link', { name: /switch to enterprise/i })).not.toBeInTheDocument();
  });

  it('crossing break-even (50 repos × 20 scans) adds the roi-breakeven-glow class and reveals CTA', () => {
    render(<RoiCalculator initial={{ repos: 50, scansPerPR: 20, engineers: 50 }} />);
    const enterprise = screen.getByTestId('roi-enterprise-card');
    expect(enterprise).toHaveClass('roi-breakeven-glow');
    expect(screen.getByRole('link', { name: /switch to enterprise/i })).toHaveAttribute('href', '#pricing-cards-heading');
  });

  it('fires pricing_roi_breakeven_reached exactly once per session on first crossing', () => {
    // Mount in opt-out (explicit-zero) pose so the breakeven event has not yet fired,
    // then rerender past break-even twice and confirm the event fires exactly once.
    const { rerender } = render(<RoiCalculator initial={{ repos: 0, scansPerPR: 0, engineers: 0 }} />);
    expect(emitSpy).not.toHaveBeenCalledWith('pricing_roi_breakeven_reached', expect.anything());
    rerender(<RoiCalculator initial={{ repos: 50, scansPerPR: 20, engineers: 50 }} />);
    rerender(<RoiCalculator initial={{ repos: 60, scansPerPR: 20, engineers: 50 }} />);
    const breakevenCalls = emitSpy.mock.calls.filter((c) => c[0] === 'pricing_roi_breakeven_reached');
    expect(breakevenCalls).toHaveLength(1);
  });

  // Plan 4 Phase 3 Inc 5 Task 5.11 (GAP 11) — cinematic break-even glow on the
  // ROI Enterprise dollar amount. Reuses the canonical hero classes
  // (.hero-cost-amount--display + .hero-dollar-glow-fire) so pricing gets the
  // same "one cinematic moment" treatment as the landing hero without adding
  // a second keyframe.
  it('applies hero-cost-amount--display + hero-dollar-glow-fire to the break-even dollar when crossed', () => {
    render(<RoiCalculator initial={{ repos: 50, scansPerPR: 20, engineers: 50 }} />);
    const breakeven = screen.getByTestId('roi-break-even');
    expect(breakeven).toHaveClass('hero-cost-amount--display');
    expect(breakeven).toHaveClass('hero-dollar-glow-fire');
    expect(breakeven.textContent).toMatch(/^\$[0-9,]+/);
  });

  it('omits the hero glow class when not yet crossed (explicit-zero pose)', () => {
    render(<RoiCalculator initial={{ repos: 0, scansPerPR: 0, engineers: 0 }} />);
    const breakeven = screen.getByTestId('roi-break-even');
    expect(breakeven.classList.contains('hero-dollar-glow-fire')).toBe(false);
  });
});
