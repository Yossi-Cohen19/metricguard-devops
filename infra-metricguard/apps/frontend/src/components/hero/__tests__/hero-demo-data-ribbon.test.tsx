import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Hero } from '@/components/hero/hero';
import { SYNTHETIC_HERO_FINDING } from '@/lib/hero/synthetic-finding';

// Plan 4 Phase 3 Inc 13 Task 13.1 — DEMO DATA ribbon contract.
// The happy variant renders the full X-Ray hero geometry; when the caller
// passes demoData={true} (i.e. there are no real findings and we're showing
// the synthetic fallback), an absolutely-positioned "DEMO DATA" ribbon
// renders in the top-right of the hero <article>. Real findings render
// WITHOUT the ribbon (demoData defaults to false).
describe('<Hero variant="happy" demoData /> — DEMO DATA ribbon (Inc 13 Task 13.1)', () => {
  it('renders the DEMO DATA ribbon when demoData={true}', () => {
    const { getByTestId } = render(
      <Hero
        variant="happy"
        finding={SYNTHETIC_HERO_FINDING}
        totalFindings={1}
        demoMode={false}
        demoData
      />,
    );
    const ribbon = getByTestId('hero-demo-data-ribbon');
    expect(ribbon).toBeInTheDocument();
    expect(ribbon.textContent).toBe('DEMO DATA');
  });

  it('does NOT render the ribbon for real findings (demoData omitted)', () => {
    const { queryByTestId } = render(
      <Hero
        variant="happy"
        finding={SYNTHETIC_HERO_FINDING}
        totalFindings={1}
        demoMode={false}
      />,
    );
    expect(queryByTestId('hero-demo-data-ribbon')).toBeNull();
  });

  it('renders the synthetic finding rule-id badge', () => {
    const { getAllByText } = render(
      <Hero
        variant="happy"
        finding={SYNTHETIC_HERO_FINDING}
        totalFindings={1}
        demoMode={false}
        demoData
      />,
    );
    expect(getAllByText('MG-GO-SSA-004').length).toBeGreaterThan(0);
  });
});
