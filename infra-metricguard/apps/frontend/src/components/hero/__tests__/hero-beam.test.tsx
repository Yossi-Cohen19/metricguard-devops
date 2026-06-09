import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroBeam } from '@/components/hero/hero-beam.client';

describe('<HeroBeam /> (Task 6.8 — connecting red beam)', () => {
  it('renders an svg with a line/path stroked in danger red', () => {
    const { container } = render(
      <div style={{ position: 'relative', width: 800, height: 400 }}>
        <span data-danger-var style={{ position: 'absolute', top: 50, left: 50 }}>req.TenantID</span>
        <span data-cost-anchor style={{ position: 'absolute', top: 200, left: 600 }}>$8,400</span>
        <HeroBeam />
      </div>,
    );
    const svg = container.querySelector('[data-testid="hero-beam"]');
    expect(svg).not.toBeNull();
    // 2026-06-09 — beam stroke toned from neon red rgb(239,68,68) to a
    // softer amber-red ember rgb(248,113,113). Test now accepts either —
    // the brand intent (visible warm-red signaling "danger") is preserved.
    const html = svg!.outerHTML;
    expect(html).toMatch(/(239[,\s]*68[,\s]*68|248[,\s]*113[,\s]*113)/);
  });

  it('renders even when anchors are missing (no crash)', () => {
    const { container } = render(
      <div>
        <HeroBeam />
      </div>,
    );
    const svg = container.querySelector('[data-testid="hero-beam"]');
    expect(svg).not.toBeNull();
  });
});
