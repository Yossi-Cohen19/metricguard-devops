import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RoiCalculator } from '../roi-calculator.client';

// 2026-06-09 — the break-even calculator (repos × scans-per-PR × 22 working
// days × per-scan price vs Enterprise monthly, with an unused engineers slider) was replaced with
// the cardinality-risk variant the landing page uses. Spec §5.3's
// "cinematic break-even moment" is retired alongside it; the new surface
// is two honest sliders + an emerald-gradient ROI output + a heuristic
// caption. These tests pin the new surface.
describe('RoiCalculator — cardinality-risk variant (2026-06-09 rewrite)', () => {
  it('renders the "Estimate your monthly cardinality risk." H2', () => {
    render(<RoiCalculator />);
    expect(
      screen.getByRole('heading', { name: /estimate your monthly cardinality risk/i, level: 2 }),
    ).toBeInTheDocument();
  });

  it('renders exactly two sliders (spend + services) — no engineers / repos / scans-per-PR', () => {
    render(<RoiCalculator />);
    const sliders = screen.getAllByRole('slider');
    expect(sliders).toHaveLength(2);
    // Negative pin: the old break-even surface labelled the sliders
    // Repos / Scans per PR / Engineers; the new surface must not.
    expect(screen.queryByText(/^Repos$/)).toBeNull();
    expect(screen.queryByText(/^Scans per PR$/)).toBeNull();
    expect(screen.queryByText(/^Engineers$/)).toBeNull();
  });

  it('first paint exposes a non-zero ROI dollar output in roi-savings-output', () => {
    render(<RoiCalculator />);
    const out = screen.getByTestId('roi-savings-output');
    expect(out.textContent).toMatch(/^\$[0-9,]+$/);
    const dollars = Number((out.textContent ?? '').replace(/[^0-9]/g, ''));
    expect(dollars).toBeGreaterThan(0);
  });

  it('output dollar uses the hero emerald gradient + tabular-nums', () => {
    render(<RoiCalculator />);
    const out = screen.getByTestId('roi-savings-output');
    expect(out.className).toMatch(/from-slate-200/);
    expect(out.className).toMatch(/to-emerald-400/);
    expect(out.className).toMatch(/tabular-nums/);
  });

  it('caption names the heuristic basis (spend + service count) and the Enterprise live-vendor path', () => {
    render(<RoiCalculator />);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/Heuristic estimate based on current spend and service count/);
    expect(text).toMatch(/Enterprise can enrich findings with opt-in live vendor telemetry/);
  });
});
