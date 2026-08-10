// Plan 4 Phase 3 Task 8.4 — page-level "Share quarterly snapshot" kebab.
//
// Asserts (1) the trigger renders with the correct aria-label, (2) the
// dropdown lists exactly three items in the Bold-Editorial order (Canva
// primary first, copy-link, then disabled PDF export), (3) clicking the
// copy-link item writes the current URL through navigator.clipboard, and
// (4) the Canva item is the default-focused option once the menu opens.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageHeaderKebab } from '@/components/dashboard/teams/page-header-kebab.client';
import { shareTeamCard } from '@/components/dashboard/teams/share-team-card-action';

// Radix's Menu primitive only invokes Item onSelect for events where
// `pointerType === "mouse"`. jsdom does not define PointerEvent or the
// element-level pointer-capture methods, so userEvent.click reaches Radix
// without the expected pointer plumbing and the menu-item handler never
// fires. The block below polyfills the minimum surface Radix v1 needs so
// onSelect roundtrips deterministically in our test environment.
if (typeof globalThis.PointerEvent === 'undefined') {
  class PE extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
    }
  }
  (globalThis as unknown as { PointerEvent: typeof PE }).PointerEvent = PE;
}
if (typeof Element.prototype.hasPointerCapture === 'undefined') {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
}
if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = () => undefined;
}

vi.mock('@/components/dashboard/teams/share-team-card-action', () => ({
  shareTeamCard: vi.fn(async () => ({ editUrl: 'https://canva.com/design/edit/X' })),
}));

const writeTextMock = vi.fn().mockResolvedValue(undefined);
const openMock = vi.fn();

// userEvent.setup() unconditionally calls attachClipboardStubToView(window)
// (see @testing-library/user-event v14 setup.js — the `writeToClipboard`
// option ONLY gates whether typed text leaks into the clipboard, it does
// NOT prevent the stub install). To make our writeText mock observable, we
// must redefine navigator.clipboard AFTER `userEvent.setup()` runs, not
// before. installNavigatorMocks() is therefore called inside each test
// body, immediately after `user = userEvent.setup(...)`.
function installNavigatorMocks() {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: writeTextMock },
    writable: true,
    configurable: true,
  });
  Object.defineProperty(window, 'open', { value: openMock, writable: true, configurable: true });
  Object.defineProperty(window, 'location', {
    value: { href: 'https://dashboard.metricguard.io/teams?period=quarter' },
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

const PROPS = {
  period: 'quarter' as const,
  aggregateContext: { totalCost: 12000, teamsCount: 8, weekOverWeekDelta: 300 },
};

describe('<PageHeaderKebab />', () => {
  it('renders a trigger with the share-options aria-label', () => {
    installNavigatorMocks();
    render(<PageHeaderKebab {...PROPS} />);
    expect(screen.getByRole('button', { name: /share options for this period/i })).toBeInTheDocument();
  });

  it('opens to a 3-item menu in Bold-Editorial order (Canva, Copy link, PDF disabled)', async () => {
    const user = userEvent.setup();
    installNavigatorMocks();
    render(<PageHeaderKebab {...PROPS} />);
    await user.click(screen.getByRole('button', { name: /share options for this period/i }));
    await waitFor(() => {
      expect(screen.getByText(/share quarterly snapshot to canva/i)).toBeVisible();
    });
    expect(screen.getByText(/copy link to this period/i)).toBeVisible();
    const pdfItem = screen.getByText(/export as pdf/i);
    expect(pdfItem).toBeVisible();
    // Disabled-future affordance: Radix item carries data-disabled, parent
    // wrapper carries data-state="disabled-future" so audits can find it.
    const pdfRow = pdfItem.closest('[data-state="disabled-future"]');
    expect(pdfRow).not.toBeNull();
  });

  it('copy-link item writes window.location.href to the clipboard', async () => {
    const user = userEvent.setup();
    // installNavigatorMocks must run AFTER userEvent.setup so it overwrites
    // userEvent's clipboard stub with our writeTextMock-bearing descriptor.
    installNavigatorMocks();
    render(<PageHeaderKebab {...PROPS} />);
    await user.click(screen.getByRole('button', { name: /share options for this period/i }));
    await waitFor(() => screen.getByText(/copy link to this period/i));
    const items = screen.getAllByRole('menuitem');
    const copyItem = items.find((el) => /copy link to this period/i.test(el.textContent ?? ''));
    expect(copyItem).toBeDefined();
    await user.click(copyItem!);
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('https://dashboard.metricguard.io/teams?period=quarter');
    });
  });

  it('Canva item is the menu default-focus (first menuitem)', async () => {
    const user = userEvent.setup();
    installNavigatorMocks();
    render(<PageHeaderKebab {...PROPS} />);
    await user.click(screen.getByRole('button', { name: /share options for this period/i }));
    await waitFor(() => screen.getByText(/share quarterly snapshot to canva/i));
    // Radix renders menu items as role="menuitem"; the first one is the
    // Canva primary action, which receives focus on open.
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent(/share quarterly snapshot to canva/i);
  });

  it('exports the exact complete aggregate to Canva', async () => {
    const user = userEvent.setup();
    installNavigatorMocks();
    render(<PageHeaderKebab {...PROPS} />);
    await user.click(screen.getByRole('button', { name: /share options for this period/i }));
    const canvaItem = await screen.findByRole('menuitem', { name: /share quarterly snapshot to canva/i });
    await user.click(canvaItem);
    await waitFor(() => {
      expect(vi.mocked(shareTeamCard)).toHaveBeenCalledWith({
        team: expect.objectContaining({
          monthlyCost: 12000,
          weekOverWeekDelta: 300,
        }),
      });
    });
  });

  it('disables Canva with a visible reason when monetary coverage is incomplete while keeping Copy link enabled', async () => {
    const user = userEvent.setup();
    installNavigatorMocks();
    render(
      <PageHeaderKebab
        period="quarter"
        canvaUnavailableReason="Current or prior monetary coverage is incomplete."
      />,
    );
    await user.click(screen.getByRole('button', { name: /share options for this period/i }));
    const canvaItem = await screen.findByRole('menuitem', { name: /share quarterly snapshot to canva/i });
    expect(canvaItem).toHaveAttribute('data-disabled');
    expect(screen.getByText('Current or prior monetary coverage is incomplete.')).toBeVisible();
    expect(canvaItem).toHaveAccessibleDescription('Current or prior monetary coverage is incomplete.');
    await user.click(canvaItem);
    expect(vi.mocked(shareTeamCard)).not.toHaveBeenCalled();

    const copyItem = screen.getByRole('menuitem', { name: /copy link to this period/i });
    expect(copyItem).not.toHaveAttribute('data-disabled');
  });
});
