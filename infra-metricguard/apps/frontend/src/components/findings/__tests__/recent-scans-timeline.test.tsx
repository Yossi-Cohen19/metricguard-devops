import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { RecentScansTimeline } from '@/components/findings/recent-scans-timeline';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget pin.
describe('<RecentScansTimeline /> (Inc 13 Task 13.10)', () => {
  it('renders 4 skeleton rows + a Run-your-first-scan CTA when empty', () => {
    render(<RecentScansTimeline scans={[]} />);
    expect(screen.getAllByTestId('scan-skeleton-row')).toHaveLength(4);
    const cta = screen.getByRole('link', { name: /run your first scan/i });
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
