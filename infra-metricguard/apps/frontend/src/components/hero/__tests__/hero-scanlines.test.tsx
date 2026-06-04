import { describe, it, expect, beforeAll } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroCodePanel } from '@/components/hero/hero-code-panel.client';

// Plan 4 Phase 3 Inc 6 Task 6.9 (GAP 12) — Persistent repeating-linear-gradient
// scanlines on the hero code panel + a vertical GSAP-driven sweep band.
// Spec §5.2 #1 — 1.2% opacity static gradient (1px line / 3px period) plus
// the existing 6s sweep band moved INTO the panel (was a sidecar before).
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

describe('<HeroCodePanel /> scanlines overlay (Task 6.9 — GAP 12)', () => {
  it('renders a static repeating-linear-gradient overlay (1px line, 3px period)', () => {
    const { container } = render(
      <HeroCodePanel code="x()" language="go" dangerVar="x" />,
    );
    const staticOverlay = container.querySelector(
      '[data-testid="hero-scanlines-static"]',
    ) as HTMLElement | null;
    expect(staticOverlay).not.toBeNull();
    const bg = staticOverlay!.style.backgroundImage;
    expect(bg).toMatch(/repeating-linear-gradient/);
    expect(bg).toMatch(/1px/);
    expect(bg).toMatch(/3px/);
  });

  it('renders the sweep band element for the GSAP 6s vertical sweep', () => {
    const { container } = render(
      <HeroCodePanel code="x()" language="go" dangerVar="x" />,
    );
    const sweep = container.querySelector('[data-testid="hero-scanlines-sweep"]');
    expect(sweep).not.toBeNull();
  });

  it('overlays are aria-hidden and pointer-events-none (decorative only)', () => {
    const { container } = render(
      <HeroCodePanel code="x()" language="go" dangerVar="x" />,
    );
    const staticOverlay = container.querySelector(
      '[data-testid="hero-scanlines-static"]',
    ) as HTMLElement;
    const sweep = container.querySelector(
      '[data-testid="hero-scanlines-sweep"]',
    ) as HTMLElement;
    expect(staticOverlay.getAttribute('aria-hidden')).toBe('true');
    expect(sweep.getAttribute('aria-hidden')).toBe('true');
    expect(staticOverlay.className).toMatch(/pointer-events-none/);
    expect(sweep.className).toMatch(/pointer-events-none/);
  });
});
