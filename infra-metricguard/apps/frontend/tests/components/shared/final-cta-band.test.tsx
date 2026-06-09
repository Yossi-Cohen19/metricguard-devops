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

describe('<FinalCtaBand /> (Spec 3 §8.4 shared closer)', () => {
  it('renders mesh-gradient section with Get Started + Talk to Sales CTAs', () => {
    render(<FinalCtaBand />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/stop paying/i);
    const primary = screen.getByRole('link', { name: /get started/i });
    expect(primary).toHaveAttribute('href', expect.stringMatching(/^\/sign-up/));
    const sales = screen.getByRole('link', { name: /talk to sales/i });
    expect(sales).toHaveAttribute('href', expect.stringContaining('mailto:contact@metricguard.io'));
  });
  it('applies the mesh-gradient utility class on the section root', () => {
    const { container } = render(<FinalCtaBand />);
    expect(container.querySelector('section.mesh-gradient')).not.toBeNull();
  });
  it('accepts a sourceTag prop that flows into the sales mailto body for attribution', () => {
    render(<FinalCtaBand sourceTag="landing-final" />);
    expect(screen.getByRole('link', { name: /talk to sales/i }))
      .toHaveAttribute('href', expect.stringContaining('landing-final'));
  });
});
