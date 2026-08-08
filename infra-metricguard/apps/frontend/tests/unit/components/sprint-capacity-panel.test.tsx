import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SprintCapacityPanel } from '@/components/findings/sprint-capacity-panel.client';
import { STORAGE_KEY } from '@/lib/sprint-plan/capacity-storage';

// jsdom in this repo ships an empty `window.localStorage` (no methods) — the
// upstream `--localstorage-file` warning at process start leaves the Storage
// implementation broken. Mirror the polyfill pattern already in use by
// tests/unit/sprint-plan-capacity-storage.test.ts so the spec-pinned
// behaviour can be exercised.
function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls: Storage = {
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    setItem(k: string, v: string) {
      Storage.prototype.setItem.call(this, k, v);
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    get length() {
      return store.size;
    },
  };
  Storage.prototype.setItem = function (k: string, v: string) {
    store.set(k, String(v));
  };
  Storage.prototype.getItem = function (k: string) {
    return store.has(k) ? store.get(k)! : null;
  };
  Storage.prototype.removeItem = function (k: string) {
    store.delete(k);
  };
  Storage.prototype.clear = function () {
    store.clear();
  };
  Object.defineProperty(window, 'localStorage', {
    value: ls,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: ls,
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  installLocalStoragePolyfill();
  window.localStorage.clear();
});

describe('<SprintCapacityPanel />', () => {
  it('renders the three Spec §4.2(f) numbers with tabular-nums', () => {
    render(
      <SprintCapacityPanel
        selectedCount={3}
        selectedMinutes={120}
        selectedMonthlyCost={1500}
        selectedCostCoverage={{ knownTotal: 1500, knownCount: 3, withheldCount: 0, unknownCount: 0, totalCount: 3 }}
        selectedIds={new Set(['a', 'b', 'c'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    expect(screen.getByLabelText(/capacity \(hours\)/i)).toHaveValue(8);
    expect(screen.getByTestId('sprint-capacity-selected-time')).toHaveTextContent('2h 0m');
    expect(screen.getByTestId('sprint-capacity-selected-savings')).toHaveTextContent('$1,500/mo');
    // tabular-nums on every figure
    expect(screen.getByTestId('sprint-capacity-selected-time')).toHaveClass('tabular-nums');
    expect(screen.getByTestId('sprint-capacity-selected-savings')).toHaveClass('tabular-nums');
  });

  it('fill bar aria-valuenow = (selectedMinutes / capacityMinutes) * 100 clamped to [0,100]', () => {
    render(
      <SprintCapacityPanel
        selectedCount={1}
        selectedMinutes={240}
        selectedMonthlyCost={100}
        selectedIds={new Set(['a'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    const bar = screen.getByRole('progressbar', { name: /capacity used/i });
    // 8h default = 480 min; 240/480 = 50%
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
  });

  it('caps aria-valuenow at 100 even when over capacity (visual fill is clamped)', () => {
    render(
      <SprintCapacityPanel
        selectedCount={1}
        selectedMinutes={600}
        selectedMonthlyCost={100}
        selectedIds={new Set(['a'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    expect(screen.getByRole('progressbar', { name: /capacity used/i })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
  });

  it('shows the --mg-danger overflow warning only when selected > capacity', () => {
    const { rerender } = render(
      <SprintCapacityPanel
        selectedCount={1}
        selectedMinutes={120}
        selectedMonthlyCost={100}
        selectedIds={new Set(['a'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    expect(screen.queryByTestId('sprint-capacity-overflow-warning')).not.toBeInTheDocument();

    rerender(
      <SprintCapacityPanel
        selectedCount={1}
        selectedMinutes={600}
        selectedMonthlyCost={100}
        selectedIds={new Set(['a'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    const warning = screen.getByTestId('sprint-capacity-overflow-warning');
    expect(warning).toBeInTheDocument();
    expect(warning).toHaveTextContent(/over capacity by 2h/i);
  });

  it('persists capacity edits to localStorage', async () => {
    const user = userEvent.setup();
    render(
      <SprintCapacityPanel
        selectedCount={0}
        selectedMinutes={0}
        selectedMonthlyCost={0}
        selectedIds={new Set()}
        onCreateJiraEpic={() => {}}
      />,
    );
    const input = screen.getByLabelText(/capacity \(hours\)/i);
    await user.clear(input);
    await user.type(input, '12');
    fireEvent.blur(input);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('12');
  });

  it('disables Create Jira epic when 0 selected, enables when >=1 with N items in label', () => {
    const { rerender } = render(
      <SprintCapacityPanel
        selectedCount={0}
        selectedMinutes={0}
        selectedMonthlyCost={0}
        selectedIds={new Set()}
        onCreateJiraEpic={() => {}}
      />,
    );
    const btn = screen.getByRole('button', { name: /create jira epic/i });
    expect(btn).toBeDisabled();

    rerender(
      <SprintCapacityPanel
        selectedCount={4}
        selectedMinutes={60}
        selectedMonthlyCost={500}
        selectedIds={new Set(['a', 'b', 'c', 'd'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    const enabled = screen.getByRole('button', { name: /create jira epic with 4 items/i });
    expect(enabled).toBeEnabled();
  });

  it('calls onCreateJiraEpic with the live selectedIds set on click', async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(
      <SprintCapacityPanel
        selectedCount={2}
        selectedMinutes={60}
        selectedMonthlyCost={500}
        selectedIds={new Set(['a', 'b'])}
        onCreateJiraEpic={spy}
      />,
    );
    await user.click(screen.getByRole('button', { name: /create jira epic with 2 items/i }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(Array.from(spy.mock.calls[0][0] as Set<string>).sort()).toEqual(['a', 'b']);
  });
});
