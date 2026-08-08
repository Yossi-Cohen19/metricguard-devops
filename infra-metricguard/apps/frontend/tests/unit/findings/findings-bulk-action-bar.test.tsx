import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { FindingsBulkActionBar } from '@/components/findings/findings-bulk-action-bar.client';
import type { FindingSummary } from '@/lib/api';

// NOTE: userEvent v14 + vitest fake timers hangs on click (microtask/setTimeout
// interaction with @sinonjs/fake-timers — see github testing-library/user-event#1115).
// fireEvent.click is the standard workaround and preserves the click semantics
// the 4 s undo-toast contract under test cares about.

vi.mock('sonner', () => ({
  toast: Object.assign(
    (msg: string) => msg,
    {
      success: vi.fn(),
      error: vi.fn(),
      message: vi.fn((label: string, opts: { action?: { onClick: () => void; label: string } }) => {
        (globalThis as { __toastAction?: () => void }).__toastAction = opts.action?.onClick;
        return 'tid';
      }),
      dismiss: vi.fn(),
    },
  ),
}));

function f(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'x', rule_id: 'MG-GO-001', severity: 'high', message: '',
    repository: 'r', file_path: 'f', confidence: 0.9,
    estimated_monthly_cost: 0, cost_withheld: false, status: 'open', owner: '',
    fingerprint: 'fp', category: '', created_at: '2026-05-01',
    ...partial,
  };
}

const SELECTED: FindingSummary[] = [
  f({ id: 'a', estimated_monthly_cost: 400, estimated_fix_minutes: 5 }),
  f({ id: 'b', estimated_monthly_cost: 1600, estimated_fix_minutes: 25 }),
];

describe('FindingsBulkActionBar', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('renders nothing when selection is empty', () => {
    const { container } = render(
      <FindingsBulkActionBar
        selected={[]}
        onCommit={vi.fn().mockResolvedValue({ success: true })}
        onClear={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders intent preview: count, total $ savings, total minutes', () => {
    render(
      <FindingsBulkActionBar
        selected={SELECTED}
        onCommit={vi.fn().mockResolvedValue({ success: true })}
        onClear={vi.fn()}
      />,
    );
    expect(screen.getByText('2 lines selected')).toBeInTheDocument();
    expect(screen.getByText('$2,000 savings if resolved')).toBeInTheDocument();
    expect(screen.getByText('~30 minutes if fixed')).toBeInTheDocument();
  });

  it('clicking Suppress defers commit by 4s; undo cancels before fire', () => {
    const onCommit = vi.fn().mockResolvedValue({ success: true });
    render(<FindingsBulkActionBar selected={SELECTED} onCommit={onCommit} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /suppress/i }));
    expect(onCommit).not.toHaveBeenCalled();
    act(() => { (globalThis as { __toastAction?: () => void }).__toastAction?.(); });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('clicking Resolve commits with status=resolved after 4s elapse if not undone', async () => {
    const onCommit = vi.fn().mockResolvedValue({ success: true });
    const onClear = vi.fn();
    render(<FindingsBulkActionBar selected={SELECTED} onCommit={onCommit} onClear={onClear} />);
    fireEvent.click(screen.getByRole('button', { name: /resolve/i }));
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(['a', 'b'], 'resolved');
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('keeps selection mounted and shows inline error when delayed commit fails', async () => {
    const onCommit = vi.fn().mockResolvedValue({
      success: false,
      error: 'API rejected the bulk operation',
    });
    const onClear = vi.fn();
    render(<FindingsBulkActionBar selected={SELECTED} onCommit={onCommit} onClear={onClear} />);
    fireEvent.click(screen.getByRole('button', { name: /resolve/i }));

    await act(async () => { vi.advanceTimersByTime(4000); });

    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByText('2 lines selected')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('API rejected the bulk operation');
  });
});
