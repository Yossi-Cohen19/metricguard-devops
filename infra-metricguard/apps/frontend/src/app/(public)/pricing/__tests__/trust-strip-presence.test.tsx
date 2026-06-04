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

  it('TrustStrip tokens carry the 20,000+ traps anchor (single source of truth from trust-numbers.ts)', () => {
    render(<PricingPage />);
    expect(screen.getByText(/20,000\+/)).toBeInTheDocument();
    expect(screen.getByText(/93\.69%/)).toBeInTheDocument();
  });
});
