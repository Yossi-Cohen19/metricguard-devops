import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const { setDemoModeMock, routerRefreshMock } = vi.hoisted(() => ({
  setDemoModeMock: vi.fn(async (enabled: boolean) => ({ enabled })),
  routerRefreshMock: vi.fn(),
}));

vi.mock('@/lib/demo-mode/actions', () => ({
  setDemoMode: setDemoModeMock,
  readDemoModeCookie: vi.fn(async () => false),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerRefreshMock, push: vi.fn() }),
  usePathname: () => '/overview',
}));

import { HeroDemoModeToggle } from '@/components/hero/hero-demo-mode-toggle.client';

// Plan 4 Phase 3 Inc 6 Task 6.14 (GAP 14) — Demo Mode toggle in the dashboard
// header. One-click anonymize mid-demo. Source-of-truth is the existing
// 'mg-demo-mode' cookie (Spec §5.7); the toggle just flips it via the
// existing `setDemoMode` server action.
describe('<HeroDemoModeToggle /> (Task 6.14 — GAP 14)', () => {
  beforeEach(() => {
    setDemoModeMock.mockClear();
    routerRefreshMock.mockClear();
  });

  it('renders a switch with aria-label "Demo Mode" and reflects initialEnabled', () => {
    render(<HeroDemoModeToggle initialEnabled={false} />);
    const toggle = screen.getByRole('switch', { name: /demo mode/i });
    expect(toggle).toBeInTheDocument();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('toggling flips aria-checked and calls setDemoMode(true)', async () => {
    render(<HeroDemoModeToggle initialEnabled={false} />);
    const toggle = screen.getByRole('switch', { name: /demo mode/i });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(setDemoModeMock).toHaveBeenCalledWith(true);
    });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('exposes data-testid="demo-mode-header-toggle" for cross-component assertions', () => {
    render(<HeroDemoModeToggle initialEnabled={true} />);
    const wrapper = screen.getByTestId('demo-mode-header-toggle');
    expect(wrapper).toBeInTheDocument();
  });
});
