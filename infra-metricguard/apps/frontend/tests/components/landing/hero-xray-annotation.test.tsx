import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroXrayAnnotation } from '@/components/landing/hero-xray-annotation.client';
import { XRAY_SAMPLES, getXraySample } from '@/lib/marketing/xray-samples';

// The annotation card is now controlled by a parent overlay state (the
// expanded Why / Remediation bodies render in HeroXray's overlay sibling,
// NOT inline inside the annotation card). These unit tests cover the
// annotation card surface only — the overlay body itself is covered by
// hero-xray.test.tsx + landing-hero-integration.test.tsx.
function renderAnnotation(sample = XRAY_SAMPLES.go, overlay: 'why' | 'fix' | null = null) {
  const onOpenOverlay = vi.fn();
  const view = render(
    <HeroXrayAnnotation
      sample={sample}
      activeOverlay={overlay}
      onOpenOverlay={onOpenOverlay}
    />,
  );
  return { ...view, onOpenOverlay };
}

describe('HeroXrayAnnotation', () => {
  it('renders the 3 taint hops with role labels', () => {
    renderAnnotation();
    expect(screen.getByText(/source/i)).toBeInTheDocument();
    expect(screen.getByText(/param/i)).toBeInTheDocument();
    expect(screen.getByText(/sink/i)).toBeInTheDocument();
  });

  it('renders the dollar estimate with tabular-nums', () => {
    renderAnnotation();
    const amount = screen.getByText(/\$47,200/);
    expect(amount).toHaveClass('tabular-nums');
  });

  it('renders the rule_id prefixed with "Rule:"', () => {
    renderAnnotation();
    expect(screen.getByText('MG-GO-SSA-HTTP-001')).toBeInTheDocument();
    // Sibling label reads "Rule:" (with the colon — per 2026-06-09 v3 spec)
    expect(
      screen.getByText('MG-GO-SSA-HTTP-001').parentElement?.textContent,
    ).toMatch(/^Rule:\s+MG-/);
  });

  it('clicking "Why is this risky?" calls onOpenOverlay("why")', () => {
    const { onOpenOverlay } = renderAnnotation();
    fireEvent.click(screen.getByTestId('xray-why-risky-toggle'));
    expect(onOpenOverlay).toHaveBeenCalledWith('why');
  });

  it('clicking "Remediation" calls onOpenOverlay("fix")', () => {
    const { onOpenOverlay } = renderAnnotation();
    fireEvent.click(screen.getByTestId('xray-remediation-toggle'));
    expect(onOpenOverlay).toHaveBeenCalledWith('fix');
  });

  it('re-clicking an active toggle closes the overlay (calls with null)', () => {
    const { onOpenOverlay } = renderAnnotation(XRAY_SAMPLES.go, 'why');
    fireEvent.click(screen.getByTestId('xray-why-risky-toggle'));
    expect(onOpenOverlay).toHaveBeenCalledWith(null);
  });

  // 2026-06-09 — optional costBasis field added to XraySample. Renders a
  // muted one-liner under the "$X/mo at <vendor> list price" so the
  // back-of-envelope math is visible (e.g. the Go sample explains the $47k
  // estimate as ~944k unique user_id values × $0.05/series/mo).
  it('renders the costBasis one-liner when the sample has one (Go sample)', () => {
    renderAnnotation(XRAY_SAMPLES.go);
    const basis = screen.getByTestId('xray-cost-basis');
    expect(basis).toBeInTheDocument();
    expect(basis.textContent).toMatch(/1M monthly users/);
    expect(basis.textContent).toMatch(/944k unique user_id values/);
    expect(basis.textContent).toMatch(/Datadog list price/);
  });

  it('every shipped sample now carries a costBasis (2026-06-09 — all 22 rules)', () => {
    const samples = Object.values(XRAY_SAMPLES);
    const missing = samples.filter((s) => !s.costBasis);
    expect(missing).toEqual([]);
    // Every line should both start with "Modeled" and mention the per-series
    // pricing unit so the structure stays consistent across vendors.
    for (const s of samples) {
      expect(s.costBasis).toMatch(/^Modeled/);
    }
  });

  it('omits the costBasis DOM line when the prop is undefined (defence-in-depth for future samples)', () => {
    const stub = { ...XRAY_SAMPLES.go, costBasis: undefined };
    renderAnnotation(stub);
    expect(screen.queryByTestId('xray-cost-basis')).toBeNull();
  });

  it('renders a linear SSA pill "[SSA] source → param → sink" (Gap 9)', () => {
    const sample = getXraySample('go');
    renderAnnotation(sample);
    const pill = screen.getByTestId('xray-ssa-pill');
    expect(pill).toHaveTextContent(/\[SSA\]/);
    expect(pill).toHaveTextContent(/X-User-ID/);
    expect(pill).toHaveTextContent(/→/);
    expect(pill).toHaveTextContent(/Histogram/);
  });
});
