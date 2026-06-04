import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AudienceToggle } from '@/components/faq/audience-toggle.client';

const routerReplace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: routerReplace }),
  usePathname: () => '/faq',
}));

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});

// jsdom in this repo ships a broken window.localStorage (no .clear() method).
// Mirror the Map-backed polyfill used by hero-rotate.test.tsx and
// sprint-plan-capacity-storage.test.ts.
function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  };
  Object.defineProperty(window, 'localStorage', { value: ls, writable: true, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: ls, writable: true, configurable: true });
}

beforeEach(() => {
  installLocalStoragePolyfill();
  routerReplace.mockClear();
  emitSpy.mockClear();
  window.localStorage.clear();
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    (globalThis as Record<string, unknown>).IntersectionObserver = class { observe(){} disconnect(){} unobserve(){} };
  }
});

describe('<AudienceToggle>', () => {
  it('renders two pills with first-person labels', () => {
    render(<AudienceToggle current="developer" />);
    expect(screen.getByRole('radio', { name: "I'm a developer" })).toBeDefined();
    expect(screen.getByRole('radio', { name: "I'm a manager" })).toBeDefined();
  });

  it('marks the current audience pill aria-checked=true', () => {
    render(<AudienceToggle current="manager" />);
    expect(screen.getByRole('radio', { name: "I'm a manager" }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: "I'm a developer" }).getAttribute('aria-checked')).toBe('false');
  });

  it('on click writes localStorage and calls router.replace with the URL alias (developer → ?audience=dev)', () => {
    render(<AudienceToggle current="manager" />);
    fireEvent.click(screen.getByRole('radio', { name: "I'm a developer" }));
    expect(window.localStorage.getItem('mg-faq-audience')).toBe('developer');
    expect(routerReplace).toHaveBeenCalledWith('/faq?audience=dev', { scroll: false });
  });

  it('on click writes ?audience=manager for manager', () => {
    render(<AudienceToggle current="developer" />);
    fireEvent.click(screen.getByRole('radio', { name: "I'm a manager" }));
    expect(window.localStorage.getItem('mg-faq-audience')).toBe('manager');
    expect(routerReplace).toHaveBeenCalledWith('/faq?audience=manager', { scroll: false });
  });

  it('emits faq_audience_toggle with {from, to}', () => {
    render(<AudienceToggle current="developer" />);
    fireEvent.click(screen.getByRole('radio', { name: "I'm a manager" }));
    expect(emitSpy).toHaveBeenCalledWith('faq_audience_toggle', { from: 'developer', to: 'manager' });
  });

  it('no-ops when clicking the already-active pill', () => {
    render(<AudienceToggle current="developer" />);
    fireEvent.click(screen.getByRole('radio', { name: "I'm a developer" }));
    expect(routerReplace).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
  });
});

describe('Toggle red underline accent — Spec §6.3', () => {
  beforeEach(() => { installLocalStoragePolyfill(); routerReplace.mockReset(); });
  it('renders a 3px red underline below the toggle in non-sticky mode', () => {
    const { container } = render(<AudienceToggle current="developer" />);
    const underline = container.querySelector('[data-testid="faq-toggle-underline"]');
    expect(underline).not.toBeNull();
    const cls = underline!.className;
    expect(cls).toMatch(/h-\[3px\]/);
    expect(cls).toMatch(/bg-\[var\(--mg-danger/);
    expect(underline!.getAttribute('aria-hidden')).toBe('true');
  });
});
