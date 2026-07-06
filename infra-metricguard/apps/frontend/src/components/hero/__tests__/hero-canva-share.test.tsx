import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Plan 4 Phase 3 Inc 13 Task 13.12 — the Canva Share2 button is now gated
// by the NEXT_PUBLIC_FEATURE_CANVA feature flag. With the flag off (the
// production default until Canva ships), the button is fully unmounted
// rather than rendered-disabled. With the flag on, the existing wire-up
// to CanvaShareDialog (Task 6.13 contract) is preserved.

// Mock the CanvaShareDialog so we can assert the finding prop without
// rendering its full body.
vi.mock('@/components/canva/canva-share-dialog.client', () => ({
  CanvaShareDialog: ({
    open,
    finding,
  }: {
    open: boolean;
    finding: { ruleId: string };
  }) =>
    open ? (
      <div data-testid="canva-share-dialog" data-finding-id={finding.ruleId}>
        Canva mock
      </div>
    ) : null,
}));

import { HeroCanvaShare } from '@/components/hero/hero-canva-share.client';
import type { HeroFinding } from '@/components/hero/hero';

const SAMPLE_FINDING: HeroFinding = {
  id: 'F-123',
  file: 'billing/handlers.go',
  line: 234,
  language: 'Go',
  ruleId: 'MG-GO-SSA-PARAM',
  code: 'metrics.With(user.ID)',
  dangerVar: 'user.ID',
  ssaTrace: 'user.ID → labels.user_id → [∞ cardinality]',
  monthlyCost: 650,
  costMath: '100,000 values x $0.0065/series/mo = $650/mo',
  vendor: 'Prometheus',
};

describe('<HeroCanvaShare /> with feature flag (Inc 13 Task 13.12)', () => {
  const original = process.env.NEXT_PUBLIC_FEATURE_CANVA;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = '1';
  });
  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_FEATURE_CANVA;
    else process.env.NEXT_PUBLIC_FEATURE_CANVA = original;
  });

  it('renders nothing when NEXT_PUBLIC_FEATURE_CANVA is unset (Inc 13 Task 13.12)', () => {
    delete process.env.NEXT_PUBLIC_FEATURE_CANVA;
    const { container } = render(
      <HeroCanvaShare finding={SAMPLE_FINDING} totalFindings={47} demoMode={false} />,
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('button', { name: /share to canva/i })).toBeNull();
  });

  it('renders a button with aria-label "Share to Canva" and disabled=false when flag is on (Task 6.13 wire-up preserved)', () => {
    render(
      <HeroCanvaShare finding={SAMPLE_FINDING} totalFindings={47} demoMode={false} />,
    );
    const btn = screen.getByRole('button', { name: /share to canva/i });
    expect(btn).toBeInTheDocument();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    expect(btn.getAttribute('aria-label')).not.toMatch(/coming in increment/i);
  });

  it('clicking opens CanvaShareDialog with the current finding (flag on)', () => {
    render(
      <HeroCanvaShare finding={SAMPLE_FINDING} totalFindings={47} demoMode={false} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /share to canva/i }));
    const dialog = screen.getByTestId('canva-share-dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog.getAttribute('data-finding-id')).toBe('MG-GO-SSA-PARAM');
  });
});
