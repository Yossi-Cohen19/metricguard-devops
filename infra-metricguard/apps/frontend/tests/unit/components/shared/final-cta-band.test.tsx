import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FinalCtaBand } from '@/components/shared/final-cta-band';

describe('<FinalCtaBand />', () => {
  it('renders headline + sub copy + two CTAs', () => {
    render(<FinalCtaBand utmSource="landing_final" />);
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /get started/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /talk to sales/i })).toBeInTheDocument();
  });

  it('Get Started link routes to /sign-up with the supplied UTM source', () => {
    render(<FinalCtaBand utmSource="pricing_final" />);
    const getStarted = screen.getByRole('link', { name: /get started/i });
    const href = getStarted.getAttribute('href') ?? '';
    expect(href).toContain('/sign-up');
    expect(href).toContain('utm_source=pricing_final');
    expect(href).toContain('utm_medium=marketing');
  });

  it('Talk to Sales opens mailto with the supplied UTM source as subject context', () => {
    render(<FinalCtaBand utmSource="faq_final" />);
    const sales = screen.getByRole('link', { name: /talk to sales/i });
    const href = sales.getAttribute('href') ?? '';
    expect(href).toMatch(/^mailto:sales@metricguard\.io/);
    expect(href).toMatch(/subject=/);
    expect(href).toContain('faq_final');
  });

  it('renders a mesh-gradient background element', () => {
    const { container } = render(<FinalCtaBand utmSource="x" />);
    expect(container.querySelector('[data-mg-mesh-gradient]')).toBeTruthy();
  });
});
