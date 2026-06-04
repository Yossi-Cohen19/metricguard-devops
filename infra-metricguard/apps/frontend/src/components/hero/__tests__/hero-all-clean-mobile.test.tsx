import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroAllClean } from '@/components/hero/hero-all-clean';

// Plan 4 Phase 3 Inc 6 Task 6.5 (GAP 17) — HeroAllClean compresses on mobile.
// Spec: outer article keeps the 400px X-Ray geometry from sm+ breakpoint,
// but on the smallest viewport the cell shrinks to 240px so it doesn't leave
// half a viewport of dead vertical space below the hero.
describe('<HeroAllClean /> mobile-compressed min-height (Task 6.5)', () => {
  it('outer article exposes both min-h-[240px] (mobile) and sm:min-h-[400px] (desktop)', () => {
    const { container } = render(
      <HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />,
    );
    const article = container.querySelector('[data-hero-variant="all-clean"]');
    expect(article).not.toBeNull();
    expect(article!.className).toMatch(/min-h-\[240px\]/);
    expect(article!.className).toMatch(/sm:min-h-\[400px\]/);
  });
});
