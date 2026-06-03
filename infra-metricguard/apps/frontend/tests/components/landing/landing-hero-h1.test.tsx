import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import Page from '@/app/(public)/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/',
}));

function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(window, 'localStorage', { value: ls, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', {
    value: ls,
    writable: true,
    configurable: true,
  });
}

beforeAll(() => {
  installLocalStoragePolyfill();
  if (typeof globalThis.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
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

describe('Landing hero H1 (Gap 3 — must wrap on 375px viewport)', () => {
  it('clamp() lower bound is 32px, not 40px', () => {
    const { container } = render(<Page />);
    const h1 = container.querySelector('h1');
    expect(h1).not.toBeNull();
    const fontSize = h1!.getAttribute('style') ?? '';
    expect(fontSize).toMatch(/clamp\(\s*32px/);
  });
  it('H1 has overflow-wrap break-word and hyphens classes', () => {
    const { container } = render(<Page />);
    const h1 = container.querySelector('h1')!;
    expect(h1.className).toMatch(/break-words/);
    expect(h1.className).toMatch(/hyphens-auto/);
  });
});
