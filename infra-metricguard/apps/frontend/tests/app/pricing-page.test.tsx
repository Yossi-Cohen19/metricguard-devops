import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PricingPage, { metadata } from '@/app/(public)/pricing/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/pricing',
}));

describe('/pricing page (Increment 5 wiring)', () => {
  it('renders the three new sections in spec order: ROI -> FAQ -> Enterprise', () => {
    render(<PricingPage />);
    const roi = screen.getByText(/drag your numbers/i).closest('section')!;
    const faq = screen.getByText(/pricing questions/i).closest('section')!;
    const ent = screen.getByText(/air-gap, on-prem, or volume/i).closest('section')!;
    expect(roi.compareDocumentPosition(faq) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(faq.compareDocumentPosition(ent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the existing hero + cards + matrix from Increment 4 untouched', () => {
    render(<PricingPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/pricing/i);
    expect(screen.getAllByText('$50', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getAllByText('$999', { exact: false }).length).toBeGreaterThan(0);
  });

  it('exposes metadata.openGraph.images pointing at /api/og?route=pricing', () => {
    const og = metadata.openGraph as { images: Array<{ url: string }> };
    expect(og.images[0].url).toContain('/api/og?route=pricing');
  });

  // Plan 4 Phase 3 / Carry-over C-3 — single source of truth for billing toggle.
  // Prior to C-3 the page rendered TWO BillingToggle instances (one standalone in
  // the header, one wired inside PricingCards). The standalone one was visual
  // noise and not wired to any price. This pin guards against a regression.
  it('renders exactly one BillingToggle (the one wired inside PricingCards) — C-3', () => {
    render(<PricingPage />);
    const billingPeriodGroups = screen.getAllByRole('group', { name: /billing period/i });
    expect(billingPeriodGroups).toHaveLength(1);
  });
});
