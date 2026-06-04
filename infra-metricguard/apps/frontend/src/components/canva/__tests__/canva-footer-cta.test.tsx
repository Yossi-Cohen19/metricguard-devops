import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { CanvaFooterCta } from '@/components/canva/canva-footer-cta';

// Plan 4 Phase 3 Inc 13 Task 13.13 — Canva footer CTA on /overview is gated
// by the NEXT_PUBLIC_FEATURE_CANVA feature flag. The PDF export button at
// the top-right of /overview is preserved (different job: PDF for board
// decks, Canva for editable presentations).

const DUMMY_DECK = {
  orgName: 'acme-co',
  dateLabel: 'June 4, 2026',
  finopsDebtMonthly: 12000,
  riskGrade: 'B' as const,
  monthOverMonthDelta: 0,
  topWasters: [],
  demoMode: false,
};

describe('<CanvaFooterCta /> (Inc 13 Task 13.13)', () => {
  const original = process.env.NEXT_PUBLIC_FEATURE_CANVA;

  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = original;
  });

  it('renders nothing when the Canva feature flag is disabled', () => {
    delete process.env.NEXT_PUBLIC_FEATURE_CANVA;
    const { container } = render(<CanvaFooterCta deck={DUMMY_DECK} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders the CTA section when the Canva feature flag is enabled', () => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = '1';
    const { getByTestId, getByText } = render(<CanvaFooterCta deck={DUMMY_DECK} />);
    expect(getByTestId('overview-section-canva-footer')).toBeInTheDocument();
    expect(getByText(/Export this dashboard as a Canva deck/i)).toBeInTheDocument();
  });
});
