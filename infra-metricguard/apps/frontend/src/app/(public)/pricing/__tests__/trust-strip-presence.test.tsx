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

  it('TrustStrip surfaces the 1,500+ OSS-repos anchor + 94.82% precision (single source of truth from trust-numbers.ts)', () => {
    render(<PricingPage />);
    // After the 2026-06-09 v3 "premium metrics row" rewrite (metallic
    // gradient + Lucide icons + vertical dividers + radial backdrop), the
    // label spans now contain a <svg> icon prefix alongside the visible
    // text, so we use a textContent matcher rather than exact-string
    // getByText. The 20,000+ traps count is in SEO metadata only — the
    // visible anchor is the 1,500+ OSS-repo block. Label retitled
    // 2026-06-09: "OSS Repos" → "Validated OSS Repos".
    expect(screen.getByText('1,500+')).toBeInTheDocument();
    expect(screen.getByText('94.82%')).toBeInTheDocument();
    expect(
      screen.getByText(
        (_content, el) =>
          el?.tagName === 'SPAN' && /^\s*Validated OSS Repos\s*$/.test(el.textContent ?? ''),
      ),
    ).toBeInTheDocument();
  });
});
