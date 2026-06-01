import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NavSidebar } from '@/components/docs/nav-sidebar.client';
import { DOCS_SECTION_MANIFEST } from '@/app/(public)/docs/_data/section-manifest';

const STORAGE_KEY = 'mg-docs-nav-collapsed';

// jsdom in this repo ships an empty window.localStorage (no methods).
// Mirror the polyfill pattern from tests/unit/sprint-plan-capacity-storage.test.ts.
function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls: Storage = {
    getItem: (k: string) => store.has(k) ? store.get(k)! : null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  };
  Storage.prototype.setItem = function (k: string, v: string) { store.set(k, String(v)); };
  Storage.prototype.getItem = function (k: string) { return store.has(k) ? store.get(k)! : null; };
  Storage.prototype.removeItem = function (k: string) { store.delete(k); };
  Storage.prototype.clear = function () { store.clear(); };
  Object.defineProperty(window, 'localStorage', { value: ls, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: ls, writable: true, configurable: true });
}

beforeEach(() => {
  installLocalStoragePolyfill();
  localStorage.clear();
});

describe('NavSidebar', () => {
  it('groups sections by spec §7.1 buckets (Getting Started / Reference / Integration / Operations)', () => {
    render(<NavSidebar sections={DOCS_SECTION_MANIFEST} />);
    for (const heading of ['Getting Started', 'Reference', 'Integration', 'Operations']) {
      expect(screen.getByRole('button', { name: new RegExp(heading, 'i') })).toBeInTheDocument();
    }
  });

  it('renders one link per section with href="/docs#<id>"', () => {
    render(<NavSidebar sections={DOCS_SECTION_MANIFEST} />);
    for (const s of DOCS_SECTION_MANIFEST) {
      const link = screen.getByRole('link', { name: s.label });
      expect(link).toHaveAttribute('href', `/docs#${s.id}`);
    }
  });

  it('clicking a group heading collapses it and writes the set to localStorage', async () => {
    const user = userEvent.setup();
    render(<NavSidebar sections={DOCS_SECTION_MANIFEST} />);
    const opsHeading = screen.getByRole('button', { name: /operations/i });
    expect(opsHeading).toHaveAttribute('aria-expanded', 'true');
    await user.click(opsHeading);
    expect(opsHeading).toHaveAttribute('aria-expanded', 'false');
    const raw = localStorage.getItem(STORAGE_KEY) ?? '[]';
    expect(JSON.parse(raw)).toContain('Operations');
  });

  it('reads collapsed state from localStorage on mount', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(['Reference']));
    render(<NavSidebar sections={DOCS_SECTION_MANIFEST} />);
    const refHeading = screen.getByRole('button', { name: /reference/i });
    expect(refHeading).toHaveAttribute('aria-expanded', 'false');
    // Section links under Reference are hidden when collapsed:
    expect(screen.queryByRole('link', { name: /cli reference/i })).not.toBeInTheDocument();
  });
});
