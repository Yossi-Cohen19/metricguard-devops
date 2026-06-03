import { describe, it, expect, vi } from 'vitest';

// Audit batch rank=53 (R934-followup infra-metricguard audit, MEDIUM).
// Pins the Clerk public-route matcher against PUBLIC_ROUTE_PATTERNS so
// a delete-by-accident on a route fails a specific named test instead
// of silently locking the public surface behind Clerk auth.
//
// Uses Clerk's createRouteMatcher via the same dynamic import path the
// middleware uses at runtime. Admin routes are NOT tested here — they
// run through a separate isAdminRoute → 404 layer.

import { PUBLIC_ROUTE_PATTERNS } from '@/middleware';

// Minimal NextRequest-like double — Clerk's createRouteMatcher only
// reads .nextUrl.pathname (or .url for the next-runtime fallback).
function fakeRequest(pathname: string): { nextUrl: URL; url: string; headers: Headers } {
  const url = new URL(`http://localhost${pathname}`);
  return {
    nextUrl: url,
    url: url.toString(),
    headers: new Headers(),
  };
}

async function makeMatcher() {
  const { createRouteMatcher } = await import('@clerk/nextjs/server');
  // The runtime call site passes PUBLIC_ROUTE_PATTERNS verbatim.
  return createRouteMatcher(PUBLIC_ROUTE_PATTERNS);
}

describe('Clerk middleware: PUBLIC_ROUTE_PATTERNS', () => {
  it('all expected public routes match', async () => {
    const isPublic = await makeMatcher();
    const expectedPublic = [
      '/',
      '/docs',
      '/faq',
      '/pricing',
      '/preview/foo',
      '/sign-in',
      '/sign-up',
      '/api/health',
      '/api/og',
      '/api/og/hero',
      '/api/og/share-card/abc',
      '/api/share/abc123',
      '/sitemap.xml',
      '/robots.txt',
      '/devtest/hero',
    ];
    for (const p of expectedPublic) {
      expect(isPublic(fakeRequest(p) as unknown as Request)).toBe(true);
    }
  });

  it('dashboard-only routes do NOT match', async () => {
    const isPublic = await makeMatcher();
    const expectedPrivate = [
      '/findings',
      '/credits',
      '/policies',
      '/teams',
      '/settings',
      '/api/credits/balance',
    ];
    for (const p of expectedPrivate) {
      expect(isPublic(fakeRequest(p) as unknown as Request)).toBe(false);
    }
  });

  it('every entry in PUBLIC_ROUTE_PATTERNS is reachable by at least one expected path', async () => {
    // Guard against a future delete dropping a pattern but leaving the
    // tests passing by accident. Iterate the const and confirm at least
    // one representative path per pattern resolves to public.
    const isPublic = await makeMatcher();
    const representative: Record<string, string> = {
      '/': '/',
      '/docs': '/docs',
      '/faq': '/faq',
      '/pricing': '/pricing',
      '/preview(.*)': '/preview/foo',
      '/sign-in(.*)': '/sign-in',
      '/sign-up(.*)': '/sign-up',
      '/api/health': '/api/health',
      '/api/og(.*)': '/api/og/hero',
      '/api/share/(.*)': '/api/share/abc123',
      '/sitemap.xml': '/sitemap.xml',
      '/robots.txt': '/robots.txt',
      '/devtest/(.*)': '/devtest/hero',
    };
    for (const pattern of PUBLIC_ROUTE_PATTERNS) {
      const sample = representative[pattern];
      expect(sample, `no representative path defined for pattern ${pattern}`).toBeDefined();
      expect(
        isPublic(fakeRequest(sample) as unknown as Request),
        `pattern ${pattern} did not match its representative path ${sample}`,
      ).toBe(true);
    }
  });
});

// Stub Clerk's middleware to avoid hitting the network during the test.
vi.mock('@clerk/nextjs/server', async () => {
  // Use the real createRouteMatcher; the test only needs that helper.
  const actual = await vi.importActual<typeof import('@clerk/nextjs/server')>(
    '@clerk/nextjs/server',
  );
  return {
    ...actual,
  };
});
