import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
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

const SAMPLE_FINDING: HeroFinding = {
  id: 'f_42',
  file: 'billing/handlers.go',
  line: 234,
  language: 'Go',
  ruleId: 'MG-GO-SSA-PARAM',
  code: 'metrics.With(user.ID)',
  dangerVar: 'user.ID',
  ssaTrace: 'user.ID → labels.user_id → [∞ cardinality]',
  monthlyCost: 650,
  costMath: '100,000 values x $0.0065/series/mo = $650/mo',
  vendor: 'Prometheus',
};

/**
 * Plan 4 Phase 2 Task 6.10 — Delete the standalone HeroXRay sidecar panel.
 *
 * GAP 8: HeroXRay rendered a hardcoded `loki/distributor.go` /
 * `counter.WithLabelValues(req.TenantID, req.UserID)` snippet that bypassed
 * Demo Mode anonymization. The rotated finding rendered through HeroData →
 * HeroCodePanel is Demo-Mode-aware; the sidecar is not. Remove the sidecar
 * so the populated hero variant shows only the rotated finding.
 */
describe('Hero — no standalone HeroXRay sidecar (Plan 4 Phase 2 Task 6.10, GAP 8)', () => {
  it('does not render the hardcoded loki counter snippet', () => {
    const { container } = render(
      <Hero
        variant="happy"
        finding={SAMPLE_FINDING}
        totalFindings={1}
        demoMode={false}
      />,
    );
    expect(container.textContent ?? '').not.toContain('counter.WithLabelValues');
    expect(container.textContent ?? '').not.toContain('loki/distributor.go');
  });

  it('does not render any HeroXRay sidecar testid (panel or scanline)', () => {
    const { container } = render(
      <Hero
        variant="happy"
        finding={SAMPLE_FINDING}
        totalFindings={1}
        demoMode={false}
      />,
    );
	    expect(container.querySelector('[data-testid="hero-x-ray-panel"]')).toBeNull();
	    expect(container.querySelector('[data-testid="hero-x-ray-scanline"]')).toBeNull();
	    expect(container.querySelector('[data-testid="hero-beam"]')).toBeNull();
	    // Also guard against the test-id name proposed in the task body, in case
    // some future PR reintroduces the sidecar under a different id.
    expect(container.querySelector('[data-testid="hero-x-ray-sidecar"]')).toBeNull();
  });
});
