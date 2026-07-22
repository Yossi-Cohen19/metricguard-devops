import { NextResponse, NextFetchEvent } from "next/server";
import type { NextRequest } from "next/server";

const CLERK_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const isClerkConfigured = CLERK_KEY && CLERK_KEY.startsWith("pk_") && CLERK_KEY.length > 20;
const ADMIN_USER_ID = process.env.ADMIN_USER_ID;
const CLERK_CSP_ORIGINS = [
  "https://*.clerk.com",
  "https://*.clerk.accounts.dev",
  "https://clerk.metricguard.io",
  "https://accounts.metricguard.io",
].join(" ");

if (process.env.NODE_ENV === "production" && ADMIN_USER_ID === "dev") {
  throw new Error(
    "middleware: ADMIN_USER_ID=\"dev\" is a development-only short-circuit and is refused in production. " +
      "Set ADMIN_USER_ID to a real Clerk user id (user_*) for prod deploys.",
  );
}

function generateNonce(): string {
  // 16 random bytes → base64 (~24 chars). Native crypto is available in
  // the Next.js edge + node middleware runtimes.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function buildCsp(nonce: string): string {
  // Next.js dev mode (HMR / React Refresh / source-map eval) requires
  // 'unsafe-eval'. Production builds compile statically and never need
  // it, so we gate the relaxation on NODE_ENV !== 'production'. Without
  // this carve-out, every client component in `next dev` fails to
  // hydrate, which breaks the Playwright e2e suite (pricing toggle,
  // see-it-run snapshot mode, etc.) and would mask real regressions.
  const devEval = process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'self'${devEval} ${CLERK_CSP_ORIGINS} https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "worker-src 'self' blob:",
    `connect-src 'self' ${CLERK_CSP_ORIGINS} https://api.clerk.com`,
    `frame-src ${CLERK_CSP_ORIGINS} https://challenges.cloudflare.com`,
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

function applySecurityHeaders(response: NextResponse, nonce: string, csp: string): NextResponse {
  response.headers.set("x-nonce", nonce);
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

// rank=53: PUBLIC_ROUTE_PATTERNS is exported as a top-level const so the
// matcher's source-of-truth lives in a single, importable place. The
// clerk-public-matcher.test.ts vitest exercises every entry against the
// same createRouteMatcher used at runtime, so a delete-by-accident in
// this list fails a specific named test rather than silently locking a
// public surface behind Clerk.
export const PUBLIC_ROUTE_PATTERNS: string[] = [
  "/",
  // /docs is a section root with nested pages (/docs/rules). An exact
  // "/docs" entry left every nested doc page falling through to Clerk,
  // which fail-closed to an anonymous 404 in production. Keep the prefix
  // form so the whole public docs surface stays reachable signed-out.
  "/docs(.*)",
  "/faq",
  "/pricing",
  "/privacy",
  "/refunds",
  "/subprocessors",
  "/terms",
  "/preview(.*)",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/api/health",
  // OG image endpoints — open-graph unfurls (Slack/Discord/Twitter/etc.)
  // hit these unauthenticated. Single prefix matches /api/og, /api/og/hero,
  // /api/og/share-card/[variant], /api/og/deck-slide/[slide].
  "/api/og(.*)",
  // Canva share-link delivery — the token in the path authorizes via
  // resolveShareLink + expiry; no Clerk session required.
  "/api/share/(.*)",
  // Search-engine crawlers (Google/Bing/etc.) — the route-config matcher
  // exclusion regex above does not cover xml/txt extensions, so these
  // need explicit public entries.
  "/sitemap.xml",
  "/robots.txt",
  // Dev-only a11y harness routes; the page handlers themselves return
  // notFound() when NODE_ENV === "production", so this matcher is safe.
  "/devtest/(.*)",
];

const PUBLIC_EXACT_PATHS = new Set([
  "/",
  "/faq",
  "/pricing",
  "/privacy",
  "/refunds",
  "/subprocessors",
  "/terms",
  "/api/health",
  "/sitemap.xml",
  "/robots.txt",
]);

const PUBLIC_PATH_PREFIXES = [
  // Matches "/docs" itself and every nested page ("/docs/rules"); the
  // boundary check below keeps unrelated paths like "/docsy" private.
  "/docs",
  "/preview",
  "/sign-in",
  "/sign-up",
  "/api/og",
  "/api/share",
  "/devtest",
] as const;

/**
 * Fast public-route proof used before Clerk middleware is constructed.
 *
 * Public pages do not need an auth handshake. Running them through
 * clerkMiddleware caused signed-out cold navigations to bounce through Clerk
 * redirects before returning to the same public page. Keep the existing Clerk
 * patterns for defense-in-depth and pin this helper against them in tests.
 */
export function isPublicPathname(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  return PUBLIC_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Dynamic import to avoid Clerk validation when key is not configured
async function getClerkMiddleware() {
  const { clerkMiddleware, createRouteMatcher } = await import("@clerk/nextjs/server");

  const isPublicRoute = createRouteMatcher(PUBLIC_ROUTE_PATTERNS);

  const isAdminRoute = createRouteMatcher(["/admin(.*)"]);

  return clerkMiddleware(async (auth, request) => {
    if (!isPublicRoute(request)) {
      await auth.protect();
    }
    if (isAdminRoute(request)) {
      const session = await auth();
      if (!session.userId || !ADMIN_USER_ID || session.userId !== ADMIN_USER_ID) {
        return new NextResponse(null, { status: 404 });
      }
    }
  });
}

// The app is canonical at the apex (metricguard.io). Requests arriving on the
// legacy dashboard.metricguard.io host are permanently redirected to the same
// path+query on the apex so old links/bookmarks keep working post-migration.
const LEGACY_HOST = "dashboard.metricguard.io";
const CANONICAL_HOST = "metricguard.io";

export default async function middleware(request: NextRequest) {
  const host = request.headers.get("host");
  if (host === LEGACY_HOST) {
    const url = request.nextUrl.clone();
    url.hostname = CANONICAL_HOST;
    url.protocol = "https";
    url.port = "";
    return NextResponse.redirect(url, 301);
  }

  const nonce = generateNonce();
  const csp = buildCsp(nonce);

  // Forward the nonce to downstream Server Components so layout.tsx can
  // attach it to ClerkProvider + ThemeProvider's injected script tags.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  // When Clerk is not configured: fail-closed in production, pass-through in dev
  if (!isClerkConfigured) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "Auth not configured" },
        { status: 503 }
      );
    }
    return applySecurityHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      nonce,
      csp,
    );
  }

  // A public page still receives the per-request CSP nonce and security
  // headers, but it must not pay for or be redirected by an auth handshake.
  if (isPublicPathname(request.nextUrl.pathname)) {
    return applySecurityHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      nonce,
      csp,
    );
  }

  const handler = await getClerkMiddleware();
  const response = await handler(request, {} as NextFetchEvent);
  if (response instanceof NextResponse) {
    return applySecurityHeaders(response, nonce, csp);
  }
  return response;
}

export const config = {
  matcher: [
    // NOTE: keep static media extensions (incl. mp4/webm — the landing ambient
    // loops) in this exclusion list. Anything NOT excluded here falls through to
    // the Clerk middleware, which fail-closes to 404 in production (it passes
    // through in dev — which is why a missing extension only breaks staging).
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|mp4|webm|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
