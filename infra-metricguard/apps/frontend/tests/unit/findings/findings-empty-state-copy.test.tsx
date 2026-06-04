import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { EmptyState } from '@/components/dashboard/empty-state';

// jsdom shim — some EnhancedFindingsTable code paths read matchMedia.
beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
});

describe('Findings page empty-state copy (Spec 1 §5)', () => {
  it('uses page-specific Bold-Editorial pitch when title prop is supplied', () => {
    render(
      <EmptyState
        variant="no-scans"
        previewHref="/preview/findings"
        title="Run your first scan to see your highest-cost finding"
      />,
    );
    expect(
      screen.getByRole('heading', { level: 3, name: /highest-cost finding/i }),
    ).toBeInTheDocument();
    // The shipped default copy must NOT show through.
    expect(screen.queryByText(/No scans uploaded yet/i)).not.toBeInTheDocument();
  });
});

// Mocks for the integration test that imports the Page module. These mocks
// must be hoisted (vi.mock is hoisted automatically) before the dynamic
// import in the test body.
vi.mock('@/lib/auth-helper', () => ({ safeAuth: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey: vi.fn().mockResolvedValue('mg_test_key') }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, fetchFindingsList: vi.fn().mockResolvedValue([]) };
});

describe('Findings page integration — empty branch copy', () => {
  it('passes Spec 1 §5 title override to EmptyState', async () => {
    const Page = (await import('@/app/(dashboard)/findings/page')).default;
    const ui = await Page();
    const { container } = render(ui as React.ReactElement);
    expect(container.textContent).toMatch(/highest-cost finding/i);
    expect(container.textContent).not.toMatch(/No scans uploaded yet/i);
  });
});
