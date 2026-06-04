import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Plan 4 Phase 3 Inc 13 Task 13.12 + 13.13 — feature flag for the (still
// in-flight) Canva integration. Default-off via env so the disabled Share2
// button (13.12) and the optional footer CTA (13.13) both stop rendering
// until `NEXT_PUBLIC_FEATURE_CANVA=1` is set in the deploy.
//
// Reads `process.env.NEXT_PUBLIC_FEATURE_CANVA`. Next.js inlines client-side
// `process.env.NEXT_PUBLIC_*` references at build time, so this works in both
// RSC and client component contexts. In tests we mutate process.env directly
// and re-import the module (no caching of the env read).

describe('isCanvaEnabled (Inc 13 Tasks 13.12 + 13.13)', () => {
  const original = process.env.NEXT_PUBLIC_FEATURE_CANVA;

  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = original;
  });

  it('returns false when the env var is unset', async () => {
    delete process.env.NEXT_PUBLIC_FEATURE_CANVA;
    const { isCanvaEnabled } = await import('@/lib/feature-flags');
    expect(isCanvaEnabled()).toBe(false);
  });

  it("returns true when the env var is exactly '1'", async () => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = '1';
    const { isCanvaEnabled } = await import('@/lib/feature-flags');
    expect(isCanvaEnabled()).toBe(true);
  });

  it("returns false when the env var is '0'", async () => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = '0';
    const { isCanvaEnabled } = await import('@/lib/feature-flags');
    expect(isCanvaEnabled()).toBe(false);
  });

  it('returns false for non-1 truthy strings (defensive against stray "true" envs)', async () => {
    process.env.NEXT_PUBLIC_FEATURE_CANVA = 'true';
    const { isCanvaEnabled } = await import('@/lib/feature-flags');
    expect(isCanvaEnabled()).toBe(false);
  });
});
