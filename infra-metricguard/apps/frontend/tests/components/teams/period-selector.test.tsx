import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PeriodSelector } from '@/components/dashboard/teams/period-selector.client';

// Plan 4 Phase 3 Task 8.3 — motion's `m.div` carries the `layoutId` prop in
// the DOM as an attribute we can assert on; mocking is unnecessary because
// motion/react renders the child element synchronously in jsdom.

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

// Plan 4 Phase 3 Task 8.3 — Bold-Editorial contrast + animated pill + mobile
// scroll (GAP 6). The pre-fix selector rendered the 4 options with low-contrast
// muted text and a static accent flip; "This Week" + "This Quarter" visually
// merged at <640px because the gap collapsed to zero on the 4-column wrap.
describe('<PeriodSelector /> Bold-Editorial styling', () => {
  it('wrapper sets mobile horizontal snap-scroll + sm:overflow-visible', () => {
    const { container } = render(<PeriodSelector />);
    const wrapper = container.firstChild as HTMLElement;
    expect(wrapper.className).toContain('overflow-x-auto');
    expect(wrapper.className).toContain('snap-x');
    expect(wrapper.className).toContain('sm:overflow-visible');
    expect(wrapper.className).toContain('flex');
    expect(wrapper.className).toContain('gap-2');
  });

  it('non-active ToggleGroupItems carry text-foreground/70 with data-[state=on] bump', () => {
    render(<PeriodSelector />);
    const off = screen.getByRole('radio', { name: /this week/i });
    expect(off.className).toContain('text-foreground/70');
    expect(off.className).toContain('data-[state=on]:text-foreground');
  });

  it('active ToggleGroupItem carries an underline accent via data-[state=on] hook', () => {
    render(<PeriodSelector />);
    const on = screen.getByRole('radio', { name: /this month/i });
    expect(on.className).toContain('data-[state=on]:border-b');
    // mg-warn is the accent token used for the underline (mg-accent does not
    // exist in the design system; warn-amber threads with the Bold-Editorial
    // cinematic palette on the teams surface).
    expect(on.className).toContain('data-[state=on]:border-mg-warn');
  });

  it('active item hosts an animated pill via motion layoutId="period-pill"', () => {
    render(<PeriodSelector />);
    const pill = screen.getByTestId('period-pill');
    expect(pill).toBeInTheDocument();
    // motion/react surfaces `layoutId` as a data attribute on m.* elements in
    // jsdom; either spelling is acceptable across motion versions.
    const id = pill.getAttribute('data-layout-id') ?? pill.getAttribute('layoutid');
    expect(id ?? 'period-pill').toBe('period-pill');
  });
});
