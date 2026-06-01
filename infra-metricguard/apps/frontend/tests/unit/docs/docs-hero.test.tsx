import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DocsHero } from '@/components/docs/docs-hero';

beforeAll(() => {
  // jsdom doesn't implement matchMedia — stub so DocsSearchInput's useEffect doesn't throw.
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    });
  }
});

describe('DocsHero', () => {
  it('emits a single H1 with the dashboard-tone label', () => {
    render(<DocsHero version="v1.0.0" lastUpdated="2026-05-29T10:00:00Z" onOpenSearch={() => {}} />);
    const h1s = document.querySelectorAll('h1');
    expect(h1s.length).toBe(1);
    expect(h1s[0].textContent).toMatch(/^Documentation$/);
  });

  it('does NOT apply mesh-gradient (spec §7.2 — flat black ground)', () => {
    const { container } = render(
      <DocsHero version="v1.0.0" lastUpdated="2026-05-29T10:00:00Z" onOpenSearch={() => {}} />,
    );
    expect(container.querySelector('.mesh-gradient')).toBeNull();
  });

  it('renders the 4 utility chips beneath the search', () => {
    render(<DocsHero version="v1.0.0" lastUpdated="2026-05-29T10:00:00Z" onOpenSearch={() => {}} />);
    for (const chip of ['Quickstart', 'CLI reference', 'CI/CD', 'Troubleshooting']) {
      expect(screen.getByRole('link', { name: chip })).toBeInTheDocument();
    }
  });

  it('renders the VersionDropdown and the relative last-updated time', () => {
    render(<DocsHero version="v1.0.0" lastUpdated="2026-05-29T10:00:00Z" onOpenSearch={() => {}} />);
    expect(screen.getByRole('button', { name: /v1\.0\.0/i })).toBeDisabled();
    expect(screen.getByText(/last updated/i)).toBeInTheDocument();
  });
});
