import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroXrayAnnotation } from '@/components/landing/hero-xray-annotation.client';
import { XRAY_PROOF_ENGINE } from '@/components/landing/hero-xray/proof-engine';
import {
  XrayPhaseContext,
  XrayReducedMotionContext,
} from '@/components/landing/hero-xray/xray-trace-context';
import type { XrayPhase } from '@/components/landing/hero-xray/use-xray-trace-sequence';
import { XRAY_SAMPLES, getXraySample } from '@/lib/marketing/xray-samples';

// The annotation card is now controlled by a parent overlay state (the
// expanded Why / Remediation bodies render in HeroXray's overlay sibling,
// NOT inline inside the annotation card). These unit tests cover the
// annotation card surface only — the overlay body itself is covered by
// hero-xray.test.tsx + landing-hero-integration.test.tsx.
function renderAnnotation(
  sample = XRAY_SAMPLES.go,
  overlay: 'why' | 'fix' | null = null,
  phase: XrayPhase = 'cost_counted',
  reducedMotion = true,
) {
  const onOpenOverlay = vi.fn();
  const view = render(
    <XrayReducedMotionContext.Provider value={reducedMotion}>
      <XrayPhaseContext.Provider value={phase}>
        <HeroXrayAnnotation
          sample={sample}
          activeOverlay={overlay}
          onOpenOverlay={onOpenOverlay}
        />
      </XrayPhaseContext.Provider>
    </XrayReducedMotionContext.Provider>,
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

  it('keeps outcome, deterministic proof, and verbatim impact above the sole detail scroll', () => {
    renderAnnotation();
    const annotation = screen.getByLabelText('Finding annotation');
    const header = screen.getByTestId('xray-annotation-header');
    const outcome = screen.getByTestId('xray-annotation-outcome');
    const proof = screen.getByTestId('xray-proof-engine');
    const impact = screen.getByTestId('xray-annotation-impact');
    const scroll = screen.getByTestId('xray-annotation-scroll');

    expect(annotation).toHaveClass('overflow-hidden');
    expect(scroll).toHaveClass('overflow-y-auto', 'overflow-x-hidden', 'min-h-0');
    expect(header).toContainElement(outcome);
    expect(header).toContainElement(proof);
    expect(header).toContainElement(impact);
    expect(scroll).not.toContainElement(outcome);
    expect(scroll).not.toContainElement(proof);
    expect(scroll).not.toContainElement(impact);
    expect(impact.querySelectorAll('p')).toHaveLength(4);
    expect(impact.querySelectorAll('p')[0]).toHaveTextContent('Cost basis');
    expect(impact.querySelectorAll('p')[1]).toHaveTextContent(XRAY_SAMPLES.go.platform);
    expect(impact.querySelectorAll('p')[2]).toHaveTextContent('Conservative pricing context');
    expect(impact.querySelectorAll('p')[3]).toHaveTextContent(XRAY_SAMPLES.go.costLine);
    expect(proof).toHaveTextContent(`Static trace · ${XRAY_PROOF_ENGINE.go}`);
    expect(outcome).toHaveAttribute('data-trace-state', 'cost_counted');
    expect(outcome).toHaveAttribute('data-revealed', 'true');
    expect(impact).toHaveAttribute('data-revealed', 'true');
    expect(outcome).toHaveStyle({ transitionDuration: '0ms' });
    expect(impact).toHaveStyle({ transitionDuration: '0ms' });
  });

  it('hides verdict and impact until their exact reveal phases', () => {
    const idle = renderAnnotation(XRAY_SAMPLES.go, null, 'idle', false);
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'false',
    );
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveClass('invisible', 'opacity-0');
    expect(screen.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'false',
    );
    expect(screen.getByTestId('xray-annotation-impact')).toHaveClass('invisible', 'opacity-0');
    idle.unmount();

    const critical = renderAnnotation(XRAY_SAMPLES.go, null, 'critical_lit', false);
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    expect(screen.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'false',
    );
    critical.unmount();

    renderAnnotation(XRAY_SAMPLES.go, null, 'cost_counted', false);
    expect(screen.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    expect(screen.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'true',
    );
  });

  it('restores the accepted visible annotation copy', () => {
    renderAnnotation();
    expect(screen.queryByText('Analyzer verdict')).not.toBeInTheDocument();
    expect(screen.getByText('Taint trace')).toBeInTheDocument();
    expect(screen.getByText('Conservative pricing context')).toBeInTheDocument();
  });

  it('uses cyan for deterministic proof/source/param, red for sink/outcome, and emerald only for remediation', () => {
    renderAnnotation(XRAY_SAMPLES.ts);
    expect(screen.getByTestId('xray-proof-engine')).toHaveClass('text-sky-300');
    expect(screen.getByTestId('hero-xray-hop-source').textContent).toMatch(/source/i);
    expect(screen.getByTestId('hero-xray-hop-source').querySelector('code')).toHaveClass(
      'text-sky-100',
    );
    expect(screen.getByTestId('hero-xray-hop-param').querySelector('code')).toHaveClass(
      'text-sky-100',
    );
    expect(screen.getByTestId('hero-xray-hop-sink').querySelector('code')).toHaveClass(
      'text-red-300',
    );
    expect(screen.getByTestId('xray-cardinality-class')).toHaveClass('text-red-300');
    expect(screen.getByTestId('xray-remediation-toggle')).toHaveClass('text-emerald-300');
    expect(screen.getByTestId('xray-annotation-impact').className).not.toMatch(
      /(?:text|border|bg)-(?:emerald|red|sky)/,
    );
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

  it('removes the redundant horizontal TRACE pill while preserving all approved hops', () => {
    const sample = getXraySample('go');
    renderAnnotation(sample);
    expect(screen.queryByTestId('xray-ssa-pill')).not.toBeInTheDocument();
    expect(screen.getByTestId('hero-xray-hop-source')).toHaveTextContent(
      sample.taintHops[0].symbol,
    );
    expect(screen.getByTestId('hero-xray-hop-sink')).toHaveTextContent(
      sample.taintHops[1].symbol,
    );
  });

  it('keeps the deterministic proof helper exhaustive for all 22 samples', () => {
    expect(Object.keys(XRAY_PROOF_ENGINE).sort()).toEqual(Object.keys(XRAY_SAMPLES).sort());
    expect(Object.values(XRAY_PROOF_ENGINE).every(Boolean)).toBe(true);
  });
});
