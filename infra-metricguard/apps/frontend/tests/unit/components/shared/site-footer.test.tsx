import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SiteFooter } from '@/components/shared/site-footer';

describe('<SiteFooter />', () => {
  it('does NOT render a Status link (status.metricguard.io retired — no status page deployed)', () => {
    render(<SiteFooter />);
    expect(screen.queryByRole('link', { name: /^status$/i })).toBeNull();
    expect(screen.queryByText(/status\.metricguard\.io/)).toBeNull();
  });

  // P8-LGL-010: the legal entity line is a compliance surface, not decoration.
  // Pinned so a future footer edit cannot silently drop it.
  it('renders the legal entity name and registered business address', () => {
    render(<SiteFooter />);
    const line = screen.getByText(/MetricGuard, Corp\./);
    expect(line.textContent).toContain('MetricGuard, Corp.');
    expect(line.textContent).toContain('131 Continental Dr, Suite 305, Newark, DE 19713, USA');
  });

  it('renders legal policy links with footer UTM', () => {
    render(<SiteFooter />);
    for (const [name, path] of [
      ['Terms', '/terms'],
      ['Privacy', '/privacy'],
      ['Subprocessors', '/subprocessors'],
      ['Refunds', '/refunds'],
    ] as const) {
      const link = screen.getByRole('link', { name: new RegExp(`^${name}$`, 'i') });
      const href = link.getAttribute('href') ?? '';
      expect(href).toMatch(new RegExp(`^${path}\\?`));
      expect(href).toContain('utm_source=footer');
    }
  });

  it('renders security, support, and contact email links', () => {
    render(<SiteFooter />);
    expect(screen.getByRole('link', { name: /^security$/i })).toHaveAttribute(
      'href',
      'mailto:support@metricguard.io?subject=Security%20report',
    );
    expect(screen.getByRole('link', { name: /^support$/i })).toHaveAttribute(
      'href',
      'mailto:support@metricguard.io',
    );
    expect(screen.getByRole('link', { name: /^contact$/i })).toHaveAttribute(
      'href',
      'mailto:contact@metricguard.io',
    );
  });

  it('routes the Pricing footer link to /pricing (not /#pricing) with footer UTM', () => {
    render(<SiteFooter />);
    const pricing = screen.getByRole('link', { name: /^pricing$/i });
    const href = pricing.getAttribute('href') ?? '';
    expect(href).toMatch(/^\/pricing\?/);
    expect(href).toContain('utm_source=footer');
    expect(href).toContain('utm_medium=marketing');
  });

  it('routes the Documentation/Docs link to /docs with footer UTM', () => {
    render(<SiteFooter />);
    const docs = screen.getByRole('link', { name: /documentation|^docs$/i });
    const href = docs.getAttribute('href') ?? '';
    expect(href).toMatch(/^\/docs\?/);
    expect(href).toContain('utm_source=footer');
  });

  it('routes the FAQ link to /faq with footer UTM', () => {
    render(<SiteFooter />);
    const faq = screen.getByRole('link', { name: /^faq$/i });
    const href = faq.getAttribute('href') ?? '';
    expect(href).toMatch(/^\/faq\?/);
    expect(href).toContain('utm_source=footer');
  });
});
