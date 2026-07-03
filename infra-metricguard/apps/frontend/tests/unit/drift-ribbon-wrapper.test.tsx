// Plan 2 Inc 4 Task 4.8 — DriftRibbonWrapper unit tests.
//
// Adapted from the plan literal: the actual `PolicyDriftEntry` shape exported
// by `derive-drift.ts` uses `previous_*`/`current_*` fields (not `old_*`/
// `new_*`). The ribbon's exported `DriftEvent` extends that with optional
// `evaluations_ago` — we use it here so the wrapper tests match production
// data shapes exactly.

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DriftRibbonWrapper } from '@/components/dashboard/policies/drift-ribbon-wrapper.client';
import type { DriftEvent } from '@/components/dashboard/policies/policy-drift-ribbon.client';

const EVT: DriftEvent = {
  repository: 'api-gateway',
  previous_hash: 'a3f1b9c2',
  current_hash: '7c0d44ab',
  previous_body: 'fail_on:\n  critical: 0\n',
  current_body: 'fail_on:\n  critical: 5\n',
  previous_evaluated_at: '2026-05-26T10:00:00Z',
  current_evaluated_at: '2026-05-28T10:00:00Z',
  degraded: false,
};

describe('<DriftRibbonWrapper />', () => {
  it('mounts the drift drawer when the ribbon View-diff button is clicked', async () => {
    render(<DriftRibbonWrapper events={[EVT]} />);

    // Drawer not yet in the DOM.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /view diff/i }));

    // 2026-06-01 abc04f2d3 moved this drawer to Radix Sheet. SheetTitle now
    // supplies the accessible name; aria-label is present but lower priority.
    const dlg = await screen.findByRole('dialog', {
      name: /policy diff.*api-gateway/i,
    });
    expect(dlg).toBeInTheDocument();
  });

  it('renders nothing when there are zero drift events', () => {
    const { container } = render(<DriftRibbonWrapper events={[]} />);
    // The ribbon returns null on empty input; the wrapper has no other output
    // until the drawer is opened, so the container collapses to empty.
    expect(container.firstChild).toBeNull();
  });
});
