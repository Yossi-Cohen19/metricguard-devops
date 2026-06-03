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

describe('Landing page — Recent cardinality bombs rotating callout (Plan 4 Phase 1 Task 5.2)', () => {
  it('renders a Recent cardinality bombs section heading', () => {
    render(<Page />);
    expect(screen.getByRole('heading', { name: /recent cardinality bombs/i })).toBeInTheDocument();
  });

  it('renders the HeroRotate pagination strip (Worst finding pagination)', () => {
    render(<Page />);
    expect(screen.getByLabelText(/worst finding pagination/i)).toBeInTheDocument();
  });

  it("renders the first rotating bomb slide (request_id Datadog tag) on initial paint", () => {
    render(<Page />);
    expect(
      screen.getByRole('heading', { name: /request_id leaks into a datadog tag/i }),
    ).toBeInTheDocument();
  });

  it('pagination strip shows 1/3 (three rotating slides wired)', () => {
    render(<Page />);
    expect(screen.getByText('1/3')).toBeInTheDocument();
  });
});
