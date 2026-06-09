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
    expect(mail.getAttribute('href')).toMatch(/^mailto:contact@metricguard\.io/);
    expect(mail.getAttribute('href')).toContain('utm_source=pricing');
  });

  // 2026-06-09 — Calendly CTA removed from the public marketing surface.
  // MetricGuard sales is email-only; the prior "Book a 30-min call" Calendly
  // link is not part of the supported contact flow.
  it('does NOT expose a Calendly / call-booking CTA (email-only sales surface)', () => {
    render(<EnterpriseContactCta />);
    expect(screen.queryByRole('link', { name: /book a 30-min call/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /calendly/i })).toBeNull();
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
