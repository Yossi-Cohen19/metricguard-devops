import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DemoModePanel } from '@/components/dashboard/demo-mode-panel.client';

global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as never;

describe('DemoModePanel — preview flip (Gap 6 / spec §8.2(a))', () => {
  it('renders the active view labelled with see what your viewers will see when ON', () => {
    render(<DemoModePanel initialDemoMode={true} isAdmin={true} />);
    // Active-view label MUST appear when ON
    expect(screen.getByText(/see what your viewers will see/i)).toBeTruthy();
  });

  it('swaps which pane shows the demo view when toggled — left becomes anonymized', async () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    // Initially the LEFT pane is the authenticated view
    const beforeLeft = screen.getByTestId('demo-preview-left').textContent ?? '';
    expect(beforeLeft).toMatch(/authenticated view/i);
    // Toggle ON (Radix Switch + React useTransition — wrap in waitFor to
    // let the deferred state update flush)
    const sw = screen.getByRole('switch', { name: /demo mode/i });
    fireEvent.click(sw);
    // After: the LEFT pane is now the demo view (panes swapped)
    await waitFor(() => {
      const afterLeft = screen.getByTestId('demo-preview-left').textContent ?? '';
      expect(afterLeft).toMatch(/demo mode view/i);
    });
  });

  it('each pane carries layoutId binding for shared-layout motion@12.40 transition', () => {
    const { container } = render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    const panes = container.querySelectorAll('[data-layout-id="demo-preview-fixture-auth"], [data-layout-id="demo-preview-fixture-demo"]');
    // motion/react renders layoutId either as data-attr or React prop; we mirror to data-* so the test can see it.
    expect(panes.length).toBe(2);
  });
});
