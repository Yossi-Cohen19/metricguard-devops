import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  DEFAULT_CAPACITY_HOURS,
  STORAGE_KEY,
  MIN_CAPACITY_HOURS,
  MAX_CAPACITY_HOURS,
  readCapacityHours,
  writeCapacityHours,
} from '@/lib/sprint-plan/capacity-storage';

// jsdom in this repo ships an empty `window.localStorage` (no methods) — the
// upstream `--localstorage-file` warning at process start leaves the Storage
// implementation broken. Mirror the polyfill pattern already in use by
// tests/components/hero-rotate.test.tsx so the spec-pinned behaviour can be
// exercised. We back the polyfill onto `Storage.prototype.setItem` so the
// QuotaExceededError spy below still has a real prototype hook to override.
function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls: Storage = {
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    setItem(k: string, v: string) {
      // Route through Storage.prototype so vi.spyOn(Storage.prototype, 'setItem')
      // can intercept writes.
      Storage.prototype.setItem.call(this, k, v);
    },
    removeItem(k: string) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
    key(i: number) {
      return Array.from(store.keys())[i] ?? null;
    },
    get length() {
      return store.size;
    },
  };
  // Provide a real prototype setItem that backs the Map so the spy target exists.
  Storage.prototype.setItem = function (k: string, v: string) {
    store.set(k, String(v));
  };
  Storage.prototype.getItem = function (k: string) {
    return store.has(k) ? store.get(k)! : null;
  };
  Storage.prototype.removeItem = function (k: string) {
    store.delete(k);
  };
  Storage.prototype.clear = function () {
    store.clear();
  };
  Object.defineProperty(window, 'localStorage', {
    value: ls,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: ls,
    writable: true,
    configurable: true,
  });
}

beforeEach(() => {
  installLocalStoragePolyfill();
  window.localStorage.clear();
});

describe('DEFAULT_CAPACITY_HOURS', () => {
  it('is 8 (one engineer-day per Spec 2 §4.2(f))', () => {
    expect(DEFAULT_CAPACITY_HOURS).toBe(8);
  });
});

describe('STORAGE_KEY', () => {
  it('is namespaced + versioned so future schema bumps do not collide', () => {
    expect(STORAGE_KEY).toBe('metricguard.sprintCapacityHours.v1');
  });
});

describe('readCapacityHours', () => {
  it('returns DEFAULT_CAPACITY_HOURS when the key is missing', () => {
    expect(readCapacityHours()).toBe(8);
  });

  it('returns the stored value when it parses to a finite number in range', () => {
    window.localStorage.setItem(STORAGE_KEY, '16');
    expect(readCapacityHours()).toBe(16);
  });

  it('returns DEFAULT_CAPACITY_HOURS when the stored value is non-numeric', () => {
    window.localStorage.setItem(STORAGE_KEY, 'eight hours please');
    expect(readCapacityHours()).toBe(8);
  });

  it('clamps below MIN_CAPACITY_HOURS up to MIN', () => {
    window.localStorage.setItem(STORAGE_KEY, '0.1');
    expect(readCapacityHours()).toBe(MIN_CAPACITY_HOURS);
    expect(MIN_CAPACITY_HOURS).toBe(0.5);
  });

  it('clamps above MAX_CAPACITY_HOURS down to MAX', () => {
    window.localStorage.setItem(STORAGE_KEY, '999');
    expect(readCapacityHours()).toBe(MAX_CAPACITY_HOURS);
    expect(MAX_CAPACITY_HOURS).toBe(80);
  });

  it('returns DEFAULT_CAPACITY_HOURS when window is undefined (RSC-safety)', () => {
    const originalWindow = globalThis.window;
    // @ts-expect-error simulate RSC environment
    delete globalThis.window;
    try {
      expect(readCapacityHours()).toBe(8);
    } finally {
      globalThis.window = originalWindow;
    }
  });
});

describe('writeCapacityHours', () => {
  it('persists a clamped value as a stringified number', () => {
    writeCapacityHours(12);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('12');
  });

  it('clamps before persisting', () => {
    writeCapacityHours(999);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(String(MAX_CAPACITY_HOURS));
  });

  it('is a no-op when window is undefined (RSC-safety)', () => {
    const originalWindow = globalThis.window;
    // @ts-expect-error simulate RSC environment
    delete globalThis.window;
    try {
      expect(() => writeCapacityHours(10)).not.toThrow();
    } finally {
      globalThis.window = originalWindow;
    }
  });

  it('swallows QuotaExceededError so private-mode Safari does not crash the panel', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    try {
      expect(() => writeCapacityHours(10)).not.toThrow();
    } finally {
      spy.mockRestore();
    }
  });
});
