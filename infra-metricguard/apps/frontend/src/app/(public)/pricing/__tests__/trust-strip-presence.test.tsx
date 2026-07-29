import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import PricingPage from '../page';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

// Pricing page is an RSC; stub out next/metadata helpers / Link for the unit harness.
vi.mock('next/link', () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }));

describe('Pricing page — TrustStrip (Spec §5.1 row 5)', () => {
  it('renders the shared ProofStrip as a labelled proof-metrics region', () => {
    render(<PricingPage />);
    expect(screen.getByRole('region', { name: /metricguard proof metrics/i })).toBeInTheDocument();
  });

  // 2026-07-30: this spec asserted the 1,500+ validated-OSS-repo and 94.82%
  // precision tiles. Both figures were withheld pending a dated, approved
  // benchmark artifact, so the assertion now covers the capability-inventory
  // tiles that replaced them. The textContent matcher survives from the
  // 2026-06-09 rewrite, where label spans gained an <svg> icon prefix.
  it('TrustStrip surfaces the capability-inventory anchors from trust-numbers.ts', () => {
    render(<PricingPage />);
    expect(screen.getByText(SHARED_TRUST_NUMBERS.rulesCount)).toBeInTheDocument();
    expect(screen.getByText(SHARED_TRUST_NUMBERS.platforms)).toBeInTheDocument();
    expect(
      screen.getByText(
        (_content, el) => el?.tagName === 'SPAN' && /^\s*Platforms\s*$/.test(el.textContent ?? ''),
      ),
    ).toBeInTheDocument();
  });

  it('renders no withheld benchmark figure on the pricing page', () => {
    render(<PricingPage />);
    expect(screen.queryByText('1,500+')).not.toBeInTheDocument();
    expect(screen.queryByText('94.82%')).not.toBeInTheDocument();
  });
});
