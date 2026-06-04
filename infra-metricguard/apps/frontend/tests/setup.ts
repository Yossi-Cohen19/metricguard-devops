import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Polyfill ResizeObserver for jsdom (required by @radix-ui/react-slider and similar Radix primitives)
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Polyfill IntersectionObserver for jsdom (required by framer-motion's useInView,
// which ScrollReveal + other landing/marketing entrance wrappers depend on).
// The polyfill never auto-fires "in view" so the default cinematic path stays
// opacity-0 in tests — which is fine, because component tests that need the
// post-entrance state set <html data-snapshot="true"> to take the plain-div
// path (C-8 / Plan 4 Phase 3).
if (typeof globalThis.IntersectionObserver === 'undefined') {
  globalThis.IntersectionObserver = class IntersectionObserver {
    constructor() {}
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    root = null;
    rootMargin = '';
    thresholds = [];
  } as unknown as typeof IntersectionObserver;
}

afterEach(() => {
  cleanup();
});
