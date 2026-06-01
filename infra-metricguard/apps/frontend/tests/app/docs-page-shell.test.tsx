import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import DocsPage from '@/app/(public)/docs/page';

beforeAll(() => {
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
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    (globalThis as Record<string, unknown>).IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  }
});

describe('/docs page after Inc 7 shell swap', () => {
  it('renders the new DocsHero H1 (not the old mesh-gradient slab)', () => {
    const { container } = render(<DocsPage />);
    expect(screen.getAllByText(/^Documentation$/)).not.toHaveLength(0);
    expect(container.querySelector('.mesh-gradient')).toBeNull();
  });

  it('preserves all 15 existing section anchors', () => {
    const { container } = render(<DocsPage />);
    const REQUIRED = ['quickstart','how-it-works','platforms','live-api','install','cli-reference','scan-flags','output-formats','ci-cd','suppression','precision','config','env-vars','performance','troubleshooting'];
    for (const id of REQUIRED) {
      expect(container.querySelector(`#${id}`)).toBeTruthy();
    }
  });

  it('mounts the NavSidebar (left), article, and TocSidebar (right)', () => {
    render(<DocsPage />);
    expect(screen.getByLabelText(/documentation sections/i)).toBeInTheDocument();
    expect(screen.getByRole('article')).toBeInTheDocument();
    expect(screen.getByText(/on this page/i)).toBeInTheDocument();
  });
});
