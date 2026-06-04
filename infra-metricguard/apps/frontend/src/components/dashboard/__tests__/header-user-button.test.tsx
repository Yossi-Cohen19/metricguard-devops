import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Plan 4 Phase 3 Inc 13 Task 13.7 — UserButton relocated from sidebar to
// the dashboard header right cluster (Yossi's V-or-E escalation reply,
// Reading B). DemoModePanel in /settings keeps its own switch but gains a
// link pointing to the canonical control. We deliberately do NOT create a
// separate UserMenuDemoToggle (avoids two redundant toggles).

// vi.hoisted runs BEFORE the import block below (vitest topo-sorts mocks
// and hoisted blocks above imports), so `isClerkConfigured` in
// header.tsx (a module-load-time constant) sees the configured Clerk
// pub-key when it computes its initial value.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY =
    'pk_test_aaaaaaaaaaaaaaaaaaaaaaaa';
});

// Make next/dynamic resolve to the mocked Clerk UserButton synchronously
// in jsdom (the default lazy/Suspense path never settles inside vitest).
vi.mock('next/dynamic', async () => {
  return {
    default: (loader: () => Promise<{ default?: unknown } | unknown>) => {
      // Render a stable marker so tests can pin placement without booting
      // the real Clerk SDK. Header.tsx is the only consumer of this mock
      // (Sidebar dropped its dynamic import in Inc 13 Task 13.7).
      void loader;
      const Marker = () => (
        <div data-testid="clerk-user-button">UserButton</div>
      );
      Marker.displayName = 'MockedDynamicClerkUserButton';
      return Marker;
    },
  };
});

// next/navigation: Header reads usePathname (breadcrumbs); HeroDemoModeToggle
// calls useRouter() so stub that too.
vi.mock('next/navigation', () => ({
  usePathname: () => '/overview',
  useRouter: () => ({
    push: () => undefined,
    replace: () => undefined,
    refresh: () => undefined,
    back: () => undefined,
    forward: () => undefined,
    prefetch: () => undefined,
  }),
}));

import { Header } from '@/components/dashboard/header';

describe('<Header /> hosts the Clerk UserButton in the right cluster (Inc 13 Task 13.7)', () => {
  it('renders the Clerk UserButton as a descendant of the <header> element', () => {
    const { container, getByTestId } = render(<Header initialDemoMode={false} />);
    const userBtn = getByTestId('clerk-user-button');
    expect(userBtn).toBeInTheDocument();
    const header = container.querySelector('header');
    expect(header).not.toBeNull();
    expect(header!.contains(userBtn)).toBe(true);
  });

  it('renders the HeroDemoModeToggle in the same header cluster', async () => {
    const { container } = render(<Header initialDemoMode={false} />);
    const header = container.querySelector('header');
    expect(header).not.toBeNull();
    // The demo toggle exposes role=switch aria-label="Demo Mode" (6.14
    // contract). It must be in the header right cluster, NOT the sidebar.
    await waitFor(() => {
      const sw = header!.querySelector('[role="switch"][aria-label="Demo Mode"]');
      expect(sw).not.toBeNull();
    });
  });
});
