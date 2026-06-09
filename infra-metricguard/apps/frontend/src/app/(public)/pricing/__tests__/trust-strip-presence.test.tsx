import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import PricingPage from '../page';

// Pricing page is an RSC; stub out next/metadata helpers / Link for the unit harness.
vi.mock('next/link', () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }));

describe('Pricing page — TrustStrip (Spec §5.1 row 5)', () => {
  it('renders the shared ProofStrip role=complementary aria-label="MetricGuard at a glance"', () => {
    render(<PricingPage />);
    expect(screen.getByRole('complementary', { name: /metricguard at a glance/i })).toBeInTheDocument();
  });

  it('TrustStrip surfaces the 1,500+ OSS-repos anchor + 93.69% precision (single source of truth from trust-numbers.ts)', () => {
    render(<PricingPage />);
    // After the 2026-06-09 "premium metrics row" rewrite, the strip shows
    // 5 stacked blocks (Languages / Rules / Engines / Precision / OSS Repos
    // Validated). The 20,000+ traps count moved to SEO metadata only — the
    // visible anchor is now the 1,500+ OSS-repo block.
    expect(screen.getByText('1,500+')).toBeInTheDocument();
    expect(screen.getByText('93.69%')).toBeInTheDocument();
    expect(screen.getByText('OSS Repos Validated')).toBeInTheDocument();
  });
});
