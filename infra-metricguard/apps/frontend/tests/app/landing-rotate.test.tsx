import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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

describe('Landing page — current pipeline section after retired Recent Bombs callout', () => {
  it('renders the Source → Sink replacement section heading', () => {
    render(<Page />);
    // 2026-06-25 dea90c5aa retired the landing Recent Bombs/HeroRotate
    // callout; 2026-06-26 138b2714d replaced that slot with Source → Sink.
    expect(screen.getByRole('heading', { name: /five layers\. one verdict\./i })).toBeInTheDocument();
  });

  it('does not render the retired Recent cardinality bombs HeroRotate callout', () => {
    render(<Page />);
    expect(screen.queryByRole('heading', { name: /recent cardinality bombs/i })).toBeNull();
    expect(screen.queryByLabelText(/worst finding pagination/i)).toBeNull();
  });

  it('renders the five current pipeline layer labels', () => {
    render(<Page />);
    for (const label of ['Semgrep', 'DFA', 'SSA', 'Signal classifier', 'LCFL']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('renders the illustrative TRUE_DANGER verdict instead of a rotating slide counter', () => {
    render(<Page />);
    expect(screen.getAllByText(/TRUE_DANGER/).length).toBeGreaterThan(0);
    expect(screen.queryByText('1/3')).toBeNull();
  });
});
