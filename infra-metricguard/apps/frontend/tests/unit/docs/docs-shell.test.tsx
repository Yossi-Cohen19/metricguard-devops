import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocsShell } from '@/components/docs/docs-shell.client';
import { DOCS_SECTION_MANIFEST } from '@/app/(public)/docs/_data/section-manifest';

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
  // cmdk calls scrollIntoView on virtual list items; jsdom lacks it.
  if (typeof window.HTMLElement.prototype.scrollIntoView !== 'function') {
    window.HTMLElement.prototype.scrollIntoView = () => {};
  }
});

const TOC = DOCS_SECTION_MANIFEST.map((s) => ({ id: s.id, label: s.label }));

describe('DocsShell', () => {
  it('renders three columns: NavSidebar, article, TocSidebar (lg+)', () => {
    render(
      <DocsShell sections={DOCS_SECTION_MANIFEST} toc={TOC}>
        <p>article body</p>
      </DocsShell>,
    );
    expect(screen.getByLabelText(/documentation sections/i)).toBeInTheDocument();
    expect(screen.getByRole('article')).toHaveTextContent('article body');
    expect(screen.getByText(/on this page/i)).toBeInTheDocument();
  });

  it('uses the spec grid: 240px | 1fr | 220px on lg+', () => {
    const { container } = render(
      <DocsShell sections={DOCS_SECTION_MANIFEST} toc={TOC}>x</DocsShell>,
    );
    const grid = container.querySelector('[data-docs-grid]');
    expect(grid).toBeTruthy();
    expect(grid!.className).toMatch(/lg:grid-cols-\[240px_1fr_220px\]/);
  });

  it('opens the DocsSearch palette when the hero search input is focused', async () => {
    const user = userEvent.setup();
    render(
      <DocsShell sections={DOCS_SECTION_MANIFEST} toc={TOC} version="v1.0.0" lastUpdated="2026-05-29T10:00:00Z">x</DocsShell>,
    );
    const input = screen.getByRole('searchbox', { name: /search docs/i });
    await user.click(input);
    expect(screen.getByRole('combobox')).toBeInTheDocument(); // cmdk input
  });
});
