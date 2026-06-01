import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { EnterpriseContactCta } from '@/components/pricing/enterprise-contact-cta';

describe('<EnterpriseContactCta>', () => {
  it('renders an H2 with the air-gap / on-prem / volume hook', () => {
    render(<EnterpriseContactCta />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/air-gap|on-prem|volume/i);
  });

  it('renders a mailto: anchor with UTM tags', () => {
    render(<EnterpriseContactCta />);
    const mail = screen.getByRole('link', { name: /email sales/i });
    expect(mail.getAttribute('href')).toMatch(/^mailto:sales@metricguard\.io/);
    expect(mail.getAttribute('href')).toContain('utm_source=pricing');
  });

  it('renders a Calendly link opening in a new tab', () => {
    render(<EnterpriseContactCta />);
    const cal = screen.getByRole('link', { name: /book a 30-min call/i });
    expect(cal.getAttribute('href')).toMatch(/^https:\/\/calendly\.com\//);
    expect(cal).toHaveAttribute('target', '_blank');
    expect(cal).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('is server-renderable (no use client directive)', async () => {
    const src = await (await import('node:fs/promises')).readFile(
      new URL('../../../src/components/pricing/enterprise-contact-cta.tsx', import.meta.url),
      'utf-8',
    );
    expect(src.startsWith("'use client'")).toBe(false);
    expect(src.startsWith('"use client"')).toBe(false);
  });
});
