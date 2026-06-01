// Plan 2 Inc 4 Task 4.4 — PolicyDriftRibbon unit tests.
//
// Adapted from the plan literal: the actual `PolicyDriftEntry` shape exported
// by `derive-drift.ts` uses `previous_hash`/`current_hash`/`previous_body`/
// `current_body` (not `old_*`/`new_*`), and does NOT carry `evaluations_ago` /
// `detected_at` — those are supplied by the ribbon's data shaper. Tests use
// the real type extended with the optional display fields, preserving the
// behavioral contract.

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PolicyDriftRibbon,
  type DriftEvent,
} from '@/components/dashboard/policies/policy-drift-ribbon.client';

const EVT: DriftEvent = {
  repository: 'api-gateway',
  previous_hash: 'a3f1b9c2',
  current_hash: '7c0d44ab',
  previous_evaluated_at: '2026-05-27T10:00:00Z',
  current_evaluated_at: '2026-05-28T10:00:00Z',
  previous_body: 'fail_on:\n  critical: 0\n',
  current_body: 'fail_on:\n  critical: 5\n',
  degraded: false,
  evaluations_ago: 1,
};

describe('<PolicyDriftRibbon />', () => {
  it('renders nothing when there are zero drift events', () => {
    const { container } = render(<PolicyDriftRibbon events={[]} onOpen={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders the repo, short-form hashes, and evaluations-ago label', () => {
    render(<PolicyDriftRibbon events={[EVT]} onOpen={() => {}} />);
    expect(screen.getByText(/api-gateway/)).toBeInTheDocument();
    expect(screen.getByText(/a3f1b9/)).toBeInTheDocument();
    expect(screen.getByText(/7c0d44/)).toBeInTheDocument();
    expect(screen.getByText(/1 evaluation ago/i)).toBeInTheDocument();
  });

  it('fires onOpen(event) when the View diff button is clicked', async () => {
    const onOpen = vi.fn();
    render(<PolicyDriftRibbon events={[EVT]} onOpen={onOpen} />);
    await userEvent.click(screen.getByRole('button', { name: /view diff/i }));
    expect(onOpen).toHaveBeenCalledWith(EVT);
  });

  it('shows the (hash-only) badge when degraded=true', () => {
    render(<PolicyDriftRibbon events={[{ ...EVT, degraded: true }]} onOpen={() => {}} />);
    expect(screen.getByText(/hash-only/i)).toBeInTheDocument();
  });
});
