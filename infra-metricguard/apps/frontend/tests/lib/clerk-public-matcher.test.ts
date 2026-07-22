import { describe, it, expect, vi } from 'vitest';

// Audit batch rank=53 (R934-followup infra-metricguard audit, MEDIUM).
// Pins the Clerk public-route matcher against PUBLIC_ROUTE_PATTERNS so
// a delete-by-accident on a route fails a specific named test instead
// of silently locking the public surface behind Clerk auth.
//
// Uses Clerk's createRouteMatcher via the same dynamic import path the
// middleware uses at runtime. Admin routes are NOT tested here — they
// run through a separate isAdminRoute → 404 layer.

import { PUBLIC_ROUTE_PATTERNS, config, isPublicPathname } from '@/middleware';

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
      // /docs is a section, not a leaf. Nested doc pages must stay public:
      // /docs/rules returned an anonymous 404 on staging AND production
      // because /docs was pinned as an exact path only, so the nested route
      // fell through to Clerk. Keep a nested sample pinned here.
      '/docs/rules',
      '/faq',
      '/pricing',
      '/privacy',
      '/refunds',
      '/subprocessors',
      '/terms',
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
      expect(isPublicPathname(p), `${p} should use the public fast path`).toBe(true);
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
      expect(isPublicPathname(p), `${p} must not use the public fast path`).toBe(false);
    }
  });

  it('public fast-path prefixes require a path boundary', () => {
    for (const p of ['/previewer', '/sign-internal', '/api/ography', '/api/shared', '/docsy']) {
      expect(isPublicPathname(p), `${p} must remain private`).toBe(false);
    }
  });

  it('every entry in PUBLIC_ROUTE_PATTERNS is reachable by at least one expected path', async () => {
    // Guard against a future delete dropping a pattern but leaving the
    // tests passing by accident. Iterate the const and confirm at least
    // one representative path per pattern resolves to public.
    const isPublic = await makeMatcher();
    const representative: Record<string, string> = {
      '/': '/',
      '/docs(.*)': '/docs/rules',
      '/faq': '/faq',
      '/pricing': '/pricing',
      '/privacy': '/privacy',
      '/refunds': '/refunds',
      '/subprocessors': '/subprocessors',
      '/terms': '/terms',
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

// The static-extension exclusion regex (config.matcher[0]). Paths it does NOT
// match bypass the Clerk middleware and are served as static files. A missing
// extension here makes the asset fall through to middleware → 404 in production
// (but pass-through in dev) — exactly the bug that froze the landing ambient
// loops (.webm/.mp4) on staging while they animated fine locally.
describe('Clerk middleware: static-asset exclusion (config.matcher)', () => {
  const matcherRe = new RegExp(`^${config.matcher[0]}$`);

  it('excludes media/static assets (incl. ambient .webm/.mp4) from the middleware', () => {
    const excluded = [
      '/hero-ambient/loop.webm',
      '/hero-ambient/loop.mp4',
      '/source-to-sink-ambient/loop.webm',
      '/source-to-sink-ambient/loop.mp4',
      '/see-it-run-ambient/loop.webm',
      '/hero-ambient/poster.png', // sanity: images were already excluded
    ];
    for (const p of excluded) {
      expect(matcherRe.test(p), `${p} should bypass the middleware (static asset)`).toBe(false);
    }
  });

  it('still routes real page/app paths through the middleware', () => {
    for (const p of ['/findings', '/settings', '/overview']) {
      expect(matcherRe.test(p), `${p} should run through the middleware`).toBe(true);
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
