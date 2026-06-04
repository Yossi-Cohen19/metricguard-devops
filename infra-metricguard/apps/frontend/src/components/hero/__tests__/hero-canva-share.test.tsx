import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Mock the CanvaShareDialog so we can assert the finding prop without
// rendering its full body. The real dialog takes `finding: FindingCardInput`
// (not a bare findingId string), so we expose the ruleId on the mock as a
// proxy for "the right finding was wired through" — this keeps the test
// honest to the real component signature while still asserting the wiring.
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
  monthlyCost: 8400,
  costMath: '~1.4M users × $0.006/series/mo',
  vendor: 'Datadog',
};

describe('<HeroCanvaShare /> (Task 6.13 — wire Share to Canva)', () => {
  it('renders a button with aria-label "Share to Canva" and disabled=false', () => {
    render(
      <HeroCanvaShare finding={SAMPLE_FINDING} totalFindings={47} demoMode={false} />,
    );
    const btn = screen.getByRole('button', { name: /share to canva/i });
    expect(btn).toBeInTheDocument();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    expect(btn.getAttribute('aria-label')).not.toMatch(/coming in increment/i);
  });

  it('clicking opens CanvaShareDialog with the current finding', () => {
    render(
      <HeroCanvaShare finding={SAMPLE_FINDING} totalFindings={47} demoMode={false} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /share to canva/i }));
    const dialog = screen.getByTestId('canva-share-dialog');
    expect(dialog).toBeInTheDocument();
    // ruleId is what our mock exposes as data-finding-id; this proves the
    // rotated finding (not a stale hardcoded value) was passed through.
    expect(dialog.getAttribute('data-finding-id')).toBe('MG-GO-SSA-PARAM');
  });
});
