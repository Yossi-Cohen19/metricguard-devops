import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AnimateSection } from '@/components/dashboard/overview-animations';

// Plan 4 Phase 3 Inc 13 Task 13.5 — section-ordering testids on /overview
// flow through `AnimateSection`'s data-testid passthrough. Without this
// passthrough, the 9-section vertical-stack ordering cannot be verified.
describe('<AnimateSection data-testid /> (Inc 13 Task 13.5)', () => {
  it('passes data-testid through to the rendered DOM element', () => {
    const { container } = render(
      <AnimateSection data-testid="overview-section-cost-hotspot-treemap">
        <p>treemap</p>
      </AnimateSection>,
    );
    const tagged = container.querySelector(
      '[data-testid="overview-section-cost-hotspot-treemap"]',
    );
    expect(tagged).not.toBeNull();
    expect(tagged?.textContent).toContain('treemap');
  });

  it('omits the attribute when no data-testid prop is passed', () => {
    const { container } = render(
      <AnimateSection>
        <p>no-id</p>
      </AnimateSection>,
    );
    expect(container.querySelector('[data-testid]')).toBeNull();
  });
});
