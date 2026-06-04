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
    // Either rgba(239,68,68,...) inline or stroke= attribute. Check outerHTML
    // so both attribute-form (stroke="rgba(...)") and inline-style form match.
    const html = svg!.outerHTML;
    expect(html).toMatch(/239[,\s]*68[,\s]*68/);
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
