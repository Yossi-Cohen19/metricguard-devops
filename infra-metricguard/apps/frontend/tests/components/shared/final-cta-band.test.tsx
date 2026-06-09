import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { FinalCtaBand } from '@/components/shared/final-cta-band';

beforeAll(() => {
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    (globalThis as Record<string, unknown>).IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  }
});

// 2026-06-09 — rewrite. Old heading "Stop Paying for Metric Explosions"
// replaced with "Run the scan before the bill exists.". Mesh-gradient
// blue/purple SaaS treatment dropped for a dark emerald-edged band. The
// secondary CTA is now "Email sales" (email-only); the prior
// "Talk to Sales" copy and Calendly CTAs are retired everywhere.
describe('<FinalCtaBand /> (Spec 3 §8.4 shared closer)', () => {
  it('renders the "Run the scan before the bill exists." heading + Email sales CTA', () => {
    render(<FinalCtaBand />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      /run the scan before the bill exists/i,
    );
    const primary = screen.getByRole('link', { name: /get started/i });
    expect(primary).toHaveAttribute('href', expect.stringMatching(/^\/sign-up/));
    const sales = screen.getByRole('link', { name: /email sales/i });
    expect(sales).toHaveAttribute('href', expect.stringContaining('mailto:contact@metricguard.io'));
  });

  it('does NOT render the retired "Talk to Sales" copy anymore', () => {
    render(<FinalCtaBand />);
    expect(screen.queryByRole('link', { name: /talk to sales/i })).toBeNull();
  });

  it('does NOT use the mesh-gradient blue/purple SaaS treatment anymore', () => {
    const { container } = render(<FinalCtaBand />);
    expect(container.querySelector('section.mesh-gradient')).toBeNull();
    // New chrome: dark band + emerald top-edge sheen.
    const section = container.querySelector('section');
    expect(section?.className).toMatch(/bg-\[#0a0e14\]/);
  });

  it('accepts a sourceTag prop that flows into the email-sales mailto body for attribution', () => {
    render(<FinalCtaBand sourceTag="landing-final" />);
    expect(screen.getByRole('link', { name: /email sales/i }))
      .toHaveAttribute('href', expect.stringContaining('landing-final'));
  });
});
