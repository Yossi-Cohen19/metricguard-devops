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
  it('renders variable taint hops with role labels', () => {
    renderAnnotation();
    expect(screen.getByTestId('hero-xray-hop-source')).toHaveTextContent(/source/i);
    expect(screen.getByTestId('hero-xray-hop-sink')).toHaveTextContent(/sink/i);
    expect(screen.queryByTestId('hero-xray-hop-param')).toBeNull();

    renderAnnotation(XRAY_SAMPLES.ts);
    expect(screen.getByTestId('hero-xray-hop-param')).toBeInTheDocument();
  });

  it('renders the conservative cost basis instead of a synthetic monthly estimate', () => {
    renderAnnotation();
    const basis = screen.getByTestId('hero-xray-cost');
    expect(basis).toHaveTextContent('Datadog APM');
    expect(basis).not.toHaveTextContent(/\$[0-9][0-9,]*\/mo/);
  });

  it('wraps taint-hop symbols between words instead of splitting short words', () => {
    renderAnnotation(XRAY_SAMPLES.json);
    const source = screen.getByTestId('hero-xray-hop-source').querySelector('code');
    const sink = screen.getByTestId('hero-xray-hop-sink').querySelector('code');
    expect(source?.className).toMatch(/break-words/);
    expect(source?.className).not.toMatch(/break-all/);
    expect(sink?.className).toMatch(/break-words/);
    expect(sink?.className).not.toMatch(/break-all/);
  });

  it('renders the rule_id prefixed with "Rule:"', () => {
    renderAnnotation();
    expect(screen.getByText('MG-GO-372')).toBeInTheDocument();
    // Sibling label reads "Rule:" (with the colon — per 2026-06-09 v3 spec)
    expect(
      screen.getByText('MG-GO-372').parentElement?.textContent,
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

  it('renders the approved costLine one-liner for the Go sample', () => {
    renderAnnotation(XRAY_SAMPLES.go);
    const basis = screen.getByTestId('xray-cost-basis');
    expect(basis).toBeInTheDocument();
    expect(basis.textContent).toMatch(/unique raw URI/);
    expect(basis.textContent).toMatch(/Datadog custom-metric pricing/);
  });

  it('every shipped sample carries approved costLine copy without fixed monthly-dollar claims', () => {
    const samples = Object.values(XRAY_SAMPLES);
    const missing = samples.filter((s) => !s.costLine);
    expect(missing).toEqual([]);
    for (const s of samples) {
      expect(s.costLine).not.toMatch(/\$[0-9][0-9,]*(?:\.\d+)?\/mo/i);
      expect(s.costLine).not.toMatch(/\b(auto-?fix|automatic fix|automated fix)\b/i);
    }
  });

  it('renders a linear TRACE pill for the approved taint hops', () => {
    const sample = getXraySample('go');
    renderAnnotation(sample);
    const pill = screen.getByTestId('xray-ssa-pill');
    expect(pill).toHaveTextContent(/\[TRACE\]/);
    expect(pill).toHaveTextContent(/HTTP request URI read/);
    expect(pill).toHaveTextContent(/→/);
    expect(pill).toHaveTextContent(/Datadog resource name/);
  });
});
