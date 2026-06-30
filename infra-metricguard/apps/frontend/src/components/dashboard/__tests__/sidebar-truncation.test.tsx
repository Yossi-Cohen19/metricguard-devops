import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Plan 4 Phase 3 Inc 13 Task 13.14 — long org/repo names must
// ellipsis-truncate at the sidebar gutter, not clip into the next column.
// Pins the canonical flex-child fix: `min-w-0` on every ancestor flex
// child + `truncate` on the visible text. The Clerk OrganizationSwitcher
// path is opaque (its DOM is owned by Clerk), so we pin the local
// fallback path which uses the same wrappers.

// next/navigation: Sidebar reads usePathname.
vi.mock('next/navigation', () => ({
  usePathname: () => '/overview',
}));

// next/dynamic: in the non-clerk-configured branch the OrganizationSwitcher
// import is never invoked, so we keep the default stub minimal.
vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

import { Sidebar } from '@/components/dashboard/sidebar';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('client_endpoint_blocked');
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('<Sidebar /> org/repo line truncation (Inc 13 Task 13.14)', () => {
  it('renders the org-switcher wrapper with min-w-0 so long names truncate', () => {
    // Force the non-clerk-configured branch by leaving the publishable key
    // unset; that path uses our local orgFallback which we instrumented.
    const original = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    try {
      const { container } = render(
        <Sidebar collapsed={false} onToggle={() => {}} />,
      );
      const wrapper = container.querySelector(
        '[data-testid="sidebar-org-switcher"]',
      );
      expect(wrapper).not.toBeNull();
      expect(wrapper!.className).toContain('min-w-0');
    } finally {
      if (original !== undefined) {
        process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = original;
      }
    }
  });

  it('the org-fallback label carries truncate + min-w-0 + title for hover', () => {
    const original = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    try {
      const { container } = render(
        <Sidebar collapsed={false} onToggle={() => {}} />,
      );
      const label = container.querySelector('[data-testid="sidebar-org-name"]');
      expect(label).not.toBeNull();
      expect(label!.className).toContain('truncate');
      expect(label!.className).toContain('min-w-0');
      expect(label!.getAttribute('title')).toBe('Local Dev Org');
    } finally {
      if (original !== undefined) {
        process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = original;
      }
    }
  });

  it('renders an authoritative server-provided Enterprise tier before the client probe runs', () => {
    render(
      <Sidebar collapsed={false} onToggle={() => {}} initialTier="enterprise" />,
    );

    expect(screen.getByTestId('sidebar-tier-chip')).toHaveTextContent(
      'Enterprise',
    );
    expect(screen.queryByText('Free')).not.toBeInTheDocument();
  });

  it('does not downgrade a server-provided paid tier when the client tier probe is blocked', async () => {
    const fetchMock = vi.mocked(global.fetch);
    const { findByTestId } = render(
      <Sidebar collapsed={false} onToggle={() => {}} initialTier="credits" />,
    );

    const chip = await findByTestId('sidebar-tier-chip');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/proxy/billing/tier-check',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(chip).toHaveTextContent('Pay-as-you-Go');
    expect(screen.queryByText('Free')).not.toBeInTheDocument();
  });
});
