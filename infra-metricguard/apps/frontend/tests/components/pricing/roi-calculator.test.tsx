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

  it('initial state shows PAYG below Enterprise → no break-even glow', () => {
    render(<RoiCalculator />);
    const enterprise = screen.getByTestId('roi-enterprise-card');
    expect(enterprise).not.toHaveClass('roi-breakeven-glow');
    expect(screen.queryByRole('link', { name: /switch to enterprise/i })).not.toBeInTheDocument();
  });

  it('crossing break-even (50 repos × 20 scans) adds the roi-breakeven-glow class and reveals CTA', () => {
    render(<RoiCalculator initial={{ repos: 50, scansPerPR: 20, engineers: 50 }} />);
    const enterprise = screen.getByTestId('roi-enterprise-card');
    expect(enterprise).toHaveClass('roi-breakeven-glow');
    expect(screen.getByRole('link', { name: /switch to enterprise/i })).toHaveAttribute('href', '#pricing-cards');
  });

  it('fires pricing_roi_breakeven_reached exactly once per session on first crossing', () => {
    // Start below breakeven (no initial → internal state starts at zero-repos/scans, not crossed).
    // With CREDIT_BASE_PRICE=$50 and ENTERPRISE=$999, breakeven is at repos×scansPerPR≈0.9,
    // so any positive value exceeds it; the zero-state prevents an immediate crossing on mount.
    const { rerender } = render(<RoiCalculator />);
    expect(emitSpy).not.toHaveBeenCalledWith('pricing_roi_breakeven_reached', expect.anything());
    rerender(<RoiCalculator initial={{ repos: 50, scansPerPR: 20, engineers: 50 }} />);
    rerender(<RoiCalculator initial={{ repos: 60, scansPerPR: 20, engineers: 50 }} />);
    const breakevenCalls = emitSpy.mock.calls.filter((c) => c[0] === 'pricing_roi_breakeven_reached');
    expect(breakevenCalls).toHaveLength(1);
  });
});
