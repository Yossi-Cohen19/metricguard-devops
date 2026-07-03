import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { RecentScansTimeline } from '@/components/findings/recent-scans-timeline';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget pin.
describe('<RecentScansTimeline /> (Inc 13 Task 13.10)', () => {
  it('renders 4 skeleton rows + the current CI-scan CTA when empty', () => {
    render(<RecentScansTimeline scans={[]} />);
    expect(screen.getAllByTestId('scan-skeleton-row')).toHaveLength(4);
    // 2026-06-29 bcd1e1c16 changed the empty-state CTA copy to point admins
    // at wiring CI instead of a generic "run your first scan" instruction.
    const cta = screen.getByRole('link', { name: /wire the first ci scan/i });
    expect(cta).toBeInTheDocument();
    expect(cta.getAttribute('href')).toBe('/settings#license-key');
  });

  it('renders nothing when scans is non-empty (callers own the populated render)', () => {
    const { container } = render(
      <RecentScansTimeline
        scans={[{ id: 's1', createdAt: '2026-06-03T00:00:00Z' }]}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('carries the empty-state-supporting-widget testid for the cross-page density Playwright spec', () => {
    render(<RecentScansTimeline scans={[]} />);
    expect(screen.getByTestId('empty-state-supporting-widget')).toBeInTheDocument();
  });
});
