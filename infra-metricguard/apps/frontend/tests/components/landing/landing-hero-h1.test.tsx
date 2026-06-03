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
  it('clamp() lower bound is 28px (defensive iteration after 32px deploy-lag verified clean)', () => {
    const { container } = render(<Page />);
    const h1 = container.querySelector('h1');
    expect(h1).not.toBeNull();
    const fontSize = h1!.getAttribute('style') ?? '';
    expect(fontSize).toMatch(/clamp\(\s*28px/);
  });
  it('H1 has overflow-wrap anywhere + word-break break-word + break-words + hyphens-auto', () => {
    const { container } = render(<Page />);
    const h1 = container.querySelector('h1')!;
    expect(h1.className).toMatch(/break-words/);
    expect(h1.className).toMatch(/hyphens-auto/);
    const style = h1.getAttribute('style') ?? '';
    expect(style).toMatch(/overflow-wrap:\s*anywhere/);
    expect(style).toMatch(/word-break:\s*break-word/);
  });
  it('H1 text-balance only applies at sm+ breakpoints (mobile gets natural wrap, not balanced)', () => {
    const { container } = render(<Page />);
    const h1 = container.querySelector('h1')!;
    expect(h1.className).toMatch(/sm:text-balance/);
    expect(h1.className).not.toMatch(/(^| )text-balance( |$)/);
  });
});
