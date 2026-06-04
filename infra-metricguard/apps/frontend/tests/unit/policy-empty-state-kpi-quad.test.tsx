// Plan 4 Phase 3 C-7 / Task 9.4 — KPI quad in PolicyEmptyState.
//
// Spec 2 §6.1 calls out the 4-tile KPI quad (Pass Rate / Total / Passed /
// Failed) as a Kept element. The pre-fix empty state hid the quad entirely
// — jumping straight to the starter-policy card — so /policies looked
// roughly 40% lighter than every other dashboard surface before the first
// scan landed. Render zero-value tiles instead so the page has visual
// weight from the first paint.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PolicyEmptyState } from '@/components/dashboard/policies/policy-empty-state.client';

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

describe('PolicyEmptyState placeholder KPI quad', () => {
  it('renders four KPI tiles (Pass Rate / Total Evaluations / Passed / Failed)', () => {
    render(<PolicyEmptyState />);
    expect(screen.getByText('Pass Rate')).toBeInTheDocument();
    expect(screen.getByText('Total Evaluations')).toBeInTheDocument();
    expect(screen.getByText('Passed')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
  });

  it('shows zero values across all four tiles', () => {
    render(<PolicyEmptyState />);
    // Pass Rate carries the % suffix; the other three are plain 0.
    expect(screen.getAllByText(/^0%?$/).length).toBeGreaterThanOrEqual(4);
  });

  it('annotates every tile with the "Awaiting first scan" subtitle', () => {
    render(<PolicyEmptyState />);
    expect(screen.getAllByText(/awaiting first scan/i).length).toBeGreaterThanOrEqual(4);
  });

  it('still renders the starter-policy card below the KPI quad', () => {
    render(<PolicyEmptyState />);
    expect(screen.getByTestId('policy-starter-yaml')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy starter policy/i })).toBeInTheDocument();
  });
});
