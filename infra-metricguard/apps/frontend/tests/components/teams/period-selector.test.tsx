import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PeriodSelector } from '@/components/dashboard/teams/period-selector.client';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/teams',
  useSearchParams: () => new URLSearchParams('period=month'),
}));

beforeEach(() => pushMock.mockClear());

describe('<PeriodSelector />', () => {
  it('renders the 4 period options with month pre-selected (from searchParams)', () => {
    render(<PeriodSelector />);
    expect(screen.getByRole('radio', { name: /this week/i })).toHaveAttribute('data-state', 'off');
    expect(screen.getByRole('radio', { name: /this month/i })).toHaveAttribute('data-state', 'on');
    expect(screen.getByRole('radio', { name: /this quarter/i })).toHaveAttribute('data-state', 'off');
    expect(screen.getByRole('radio', { name: /all time/i })).toHaveAttribute('data-state', 'off');
  });

  it('pushes a new searchParam when a different period is clicked', async () => {
    const user = userEvent.setup();
    render(<PeriodSelector />);
    await user.click(screen.getByRole('radio', { name: /this quarter/i }));
    expect(pushMock).toHaveBeenCalledWith('/teams?period=quarter', { scroll: false });
  });

  it('does not push when the same period is re-clicked (Radix returns empty string on toggle-off)', async () => {
    const user = userEvent.setup();
    render(<PeriodSelector />);
    await user.click(screen.getByRole('radio', { name: /this month/i }));
    // Radix ToggleGroup with type="single" emits '' on de-select — selector must
    // ignore it (otherwise we'd clobber the URL with ?period=).
    expect(pushMock).not.toHaveBeenCalled();
  });
});
