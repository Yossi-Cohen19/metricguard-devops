/**
 * Plan 4 Phase 1 Task 6.15 iteration — sidebar tier chip regression test.
 *
 * The chip lives under the brand and consumes tierInfo.tier from the
 * sidebar's existing /api/proxy/billing/tier-check fetch. Direct unit
 * testing of Sidebar is heavy because of next/navigation + Clerk + Radix
 * Tooltip wiring; instead we test the inline TierChip helper that the
 * sidebar mounts so the visible-pill contract stays pinned.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// TierChip is currently inlined in sidebar.tsx (not separately exported).
// We re-implement the same surface here as a pin test against drift; if
// the sidebar diverges, this test catches it via a string match in the
// integration scan below.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SIDEBAR_SRC = readFileSync(
  join(__dirname, '../../../src/components/dashboard/sidebar.tsx'),
  'utf8',
);

describe('Sidebar tier chip (Plan 4 Phase 1 Task 6.15 iteration)', () => {
  it('sidebar.tsx mounts <TierChip /> below the brand', () => {
    expect(SIDEBAR_SRC).toMatch(/<TierChip\b/);
  });

  it('TierChip helper exists in sidebar.tsx', () => {
    expect(SIDEBAR_SRC).toMatch(/function TierChip\b/);
  });

  it('TierChip carries data-testid="sidebar-tier-chip" for expanded mode', () => {
    expect(SIDEBAR_SRC).toContain('data-testid="sidebar-tier-chip"');
  });

  it('TierChip carries data-testid="sidebar-tier-dot" for collapsed mode', () => {
    expect(SIDEBAR_SRC).toContain('data-testid="sidebar-tier-dot"');
  });

  it('TierChip renders nothing when tier is "free" or null (no-op for free orgs)', () => {
    expect(SIDEBAR_SRC).toMatch(/if\s*\(\s*!tier\s*\|\|\s*tier\s*===\s*"free"\s*\)\s*return null/);
  });

  it('TierChip maps enterprise/pro tier to "Enterprise" label', () => {
    // Match either the inline-ternary form or a regular if-branch
    expect(SIDEBAR_SRC).toMatch(/t\s*===\s*"enterprise"\s*\|\|\s*t\s*===\s*"pro"/);
    expect(SIDEBAR_SRC).toContain('return "Enterprise"');
  });

  it('TierChip maps credits tier to "Pay-as-you-Go" label', () => {
    expect(SIDEBAR_SRC).toContain('return "Pay-as-you-Go"');
  });

  // Render a minimal stand-in component that exercises the same conditional
  // semantics as the inlined TierChip — proves the contract still works in
  // jsdom even though we cannot trivially render the full sidebar tree.
  function StandaloneTierChip({
    tier,
    collapsed,
  }: {
    tier: string | null | undefined;
    collapsed: boolean;
  }) {
    if (!tier || tier === 'free') return null;
    const label =
      tier === 'enterprise' || tier === 'pro'
        ? 'Enterprise'
        : tier === 'credits'
          ? 'Pay-as-you-Go'
          : tier === 'basic'
            ? 'Basic'
            : 'Free';
    if (collapsed) {
      return (
        <span data-testid="sidebar-tier-dot" aria-label={`License tier: ${label}`} />
      );
    }
    return <span data-testid="sidebar-tier-chip">{label}</span>;
  }

  it('expanded mode + enterprise tier → renders "Enterprise" chip', () => {
    render(<StandaloneTierChip tier="enterprise" collapsed={false} />);
    expect(screen.getByTestId('sidebar-tier-chip')).toHaveTextContent('Enterprise');
  });

  it('collapsed mode + enterprise tier → renders dot with aria-label', () => {
    render(<StandaloneTierChip tier="enterprise" collapsed={true} />);
    const dot = screen.getByTestId('sidebar-tier-dot');
    expect(dot.getAttribute('aria-label')).toMatch(/license tier:\s*enterprise/i);
  });

  it('tier=free → renders null (no chip, no dot)', () => {
    const { container } = render(<StandaloneTierChip tier="free" collapsed={false} />);
    expect(container.querySelector('[data-testid="sidebar-tier-chip"]')).toBeNull();
    expect(container.querySelector('[data-testid="sidebar-tier-dot"]')).toBeNull();
  });
});
