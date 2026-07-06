import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PricingPage, { metadata } from '@/app/(public)/pricing/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/pricing',
}));

describe('/pricing page (Increment 5 wiring)', () => {
  // 2026-06-09 — ROI calculator heading retitled "Drag your numbers" →
  // "Estimate your monthly cardinality risk." The break-even surface
  // (engineers slider + crossing CTA) was retired alongside it.
  it('renders ROI -> FAQ -> Enterprise sections in spec order', () => {
    render(<PricingPage />);
    const roi = screen.getByText(/estimate your monthly cardinality risk/i).closest('section')!;
    const faq = screen.getByText(/pricing questions/i).closest('section')!;
    const ent = screen.getByText(/air-gap, on-prem, or volume/i).closest('section')!;
    expect(roi.compareDocumentPosition(faq) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(faq.compareDocumentPosition(ent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the live price anchor numbers visible ($25 + $750) post-redesign', () => {
    render(<PricingPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/pricing/i);
    expect(screen.getAllByText('$25', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getAllByText('$750', { exact: false }).length).toBeGreaterThan(0);
  });

  it('exposes metadata.openGraph.images pointing at /api/og?route=pricing', () => {
    const og = metadata.openGraph as { images: Array<{ url: string }> };
    expect(og.images[0].url).toContain('/api/og?route=pricing');
  });

  // 2026-06-09 — BillingToggle removed entirely (monthly/annual toggle was
  // display-only with no STRIPE_PRICE_ENTERPRISE_ANNUAL SKU wired). Restore
  // the toggle the day the annual SKU ships.
  it('does NOT render a Monthly/Annual BillingToggle anywhere on /pricing', () => {
    render(<PricingPage />);
    expect(screen.queryAllByRole('group', { name: /billing period/i })).toHaveLength(0);
  });
});
