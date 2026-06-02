// Plan 2 Inc 4 Task 4.4 — PolicyDriftDrawer unit tests.
//
// Adapted from the plan literal: actual `PolicyDriftEntry` uses
// `previous_body`/`current_body` (not `old_body`/`new_body`) and
// `previous_hash`/`current_hash`. Same behavioral contract preserved.

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PolicyDriftDrawer } from '@/components/dashboard/policies/policy-drift-drawer.client';
import type { DriftEvent } from '@/components/dashboard/policies/policy-drift-ribbon.client';

// react-syntax-highlighter splits YAML tokens across many <span>s so
// `getByText('critical: 0')` can't find a single text node. This matcher
// flattens an element's recursive textContent and tests against it — same
// behavioral assertion ("the rendered diff contains the literal YAML"),
// implementation-detail tolerant.
const containsText = (needle: string) => (_content: string, node: Element | null): boolean => {
  if (!node) return false;
  const hasText = (n: Element) => (n.textContent ?? '').includes(needle);
  if (!hasText(node)) return false;
  const childHasText = Array.from(node.children).some((child) => hasText(child as Element));
  return !childHasText;
};

const BASE: DriftEvent = {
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

describe('<PolicyDriftDrawer />', () => {
  it('renders both YAML bodies side-by-side when non-degraded', () => {
    render(<PolicyDriftDrawer event={BASE} open={true} onClose={() => {}} />);
    expect(screen.getByText(containsText('critical: 0'))).toBeInTheDocument();
    expect(screen.getByText(containsText('critical: 5'))).toBeInTheDocument();
  });

  it('renders the hash-only fallback when degraded=true', () => {
    render(
      <PolicyDriftDrawer
        event={{ ...BASE, degraded: true, previous_body: undefined, current_body: undefined }}
        open={true}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(/policy_bodies not available/i)).toBeInTheDocument();
    expect(screen.queryByText(containsText('critical: 0'))).not.toBeInTheDocument();
  });

  it('renders nothing when open=false', () => {
    const { container } = render(
      <PolicyDriftDrawer event={BASE} open={false} onClose={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('fires onClose when the close button is clicked', async () => {
    // Audit batch rank=18 — was hand-rolled <div role="dialog"> with a header
    // <Button aria-label="Close drift drawer"/>. Now wraps Radix Dialog via
    // <Sheet>, whose built-in close button uses the sr-only label "Close".
    const onClose = vi.fn();
    render(<PolicyDriftDrawer event={BASE} open={true} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: /^close$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
