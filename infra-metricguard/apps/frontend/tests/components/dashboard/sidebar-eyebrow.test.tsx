import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Sidebar consumes @clerk/nextjs via next/dynamic + ssr:false; the dynamic
// wrapper resolves to null on first render in jsdom so we never actually hit
// the Clerk module, but mock defensively so any change to the import shape
// stays test-safe.
vi.mock('@clerk/nextjs', () => ({
  OrganizationSwitcher: () => null,
  UserButton: () => null,
  useOrganization: () => ({ organization: null }),
  useUser: () => ({ user: null }),
  useAuth: () => ({ isLoaded: true, isSignedIn: false }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/teams' }));

import { Sidebar } from '@/components/dashboard/sidebar';

describe('<Sidebar /> section eyebrow polish (GAP 11)', () => {
  it('first eyebrow uses font-mono + uppercase + tracking-[0.16em] + muted/80', () => {
    render(<Sidebar collapsed={false} onToggle={() => {}} />);
    const finOps = screen.getByText(/finops/i);
    expect(finOps.className).toMatch(/font-mono/);
    expect(finOps.className).toMatch(/uppercase/);
    expect(finOps.className).toMatch(/tracking-\[0\.16em\]/);
    expect(finOps.className).toMatch(/text-muted-foreground\/80/);
  });
});
