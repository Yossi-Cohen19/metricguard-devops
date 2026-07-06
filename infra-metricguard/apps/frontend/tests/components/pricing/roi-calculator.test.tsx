import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RoiCalculator } from '@/components/pricing/roi-calculator.client';
import { ROI_SNAPSHOT_DEFAULTS } from '@/lib/marketing/roi';

// 2026-06-09 — the break-even calculator (repos × scans-per-PR × engineers
// vs Enterprise monthly) was retired in favour of the cardinality-risk variant from the
// landing page. Tests pinned the prior "rationed glow on first paint" +
// "switch to enterprise CTA on crossing" behaviours; both are gone with
// the surface change.

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});

describe('<RoiCalculator> (cardinality-risk variant — 2026-06-09)', () => {
  beforeEach(() => {
    emitSpy.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders exactly two sliders (spend + services) — engineers / repos / scans-per-PR are gone', () => {
    render(<RoiCalculator />);
    expect(screen.getAllByRole('slider')).toHaveLength(2);
    expect(screen.queryByRole('slider', { name: /repos/i })).toBeNull();
    expect(screen.queryByRole('slider', { name: /scans per pr/i })).toBeNull();
    expect(screen.queryByRole('slider', { name: /engineers/i })).toBeNull();
  });

  it('default-pose ROI dollar output is non-zero', () => {
    render(<RoiCalculator />);
    const out = screen.getByTestId('roi-savings-output');
    const dollars = Number((out.textContent ?? '').replace(/[^0-9]/g, ''));
    expect(dollars).toBeGreaterThan(0);
  });

  it('ARIA values on the two sliders match ROI_SNAPSHOT_DEFAULTS in field order', () => {
    render(<RoiCalculator />);
    const sliders = screen.getAllByRole('slider');
    expect(Number(sliders[0].getAttribute('aria-valuenow'))).toBe(
      ROI_SNAPSHOT_DEFAULTS.currentSpendUSD,
    );
    expect(Number(sliders[1].getAttribute('aria-valuenow'))).toBe(
      ROI_SNAPSHOT_DEFAULTS.services,
    );
  });

  it('debounces slider input and emits roi_snapshot_input_change with surface=pricing', () => {
    render(<RoiCalculator />);
    const sliders = screen.getAllByRole('slider');
    fireEvent.keyDown(sliders[1], { key: 'ArrowRight' });
    expect(emitSpy).not.toHaveBeenCalledWith(
      'roi_snapshot_input_change',
      expect.anything(),
    );
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(emitSpy).toHaveBeenCalledWith(
      'roi_snapshot_input_change',
      expect.objectContaining({ input: 'services', surface: 'pricing' }),
    );
  });

  it('does NOT render any of the retired break-even surface: no glow, no switch-to-enterprise CTA, no roi-break-even testid', () => {
    render(<RoiCalculator />);
    expect(document.querySelector('.roi-breakeven-glow')).toBeNull();
    expect(screen.queryByRole('link', { name: /switch to enterprise/i })).toBeNull();
    expect(screen.queryByTestId('roi-break-even')).toBeNull();
    expect(screen.queryByTestId('roi-enterprise-card')).toBeNull();
  });
});
