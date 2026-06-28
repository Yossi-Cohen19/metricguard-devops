/**
 * Builds the server-to-server headers the admin proxy attaches when calling
 * the Go API's `/api/v1/admin/*` routes.
 *
 * SERVER-ONLY: import this only from route handlers / Server Components. The
 * secret is read from `ADMIN_API_SECRET` (no `NEXT_PUBLIC_` prefix), so Next.js
 * never inlines it into a client bundle — in a client context the value is
 * simply `undefined` (no leak), but the header would then be missing.
 *
 * P5-ADMIN-001: the backend `AdminGuard` requires BOTH headers —
 *   - `X-Admin-User-ID`: the founder's Clerk user id (a *knowable* value), and
 *   - `X-Admin-Secret`:  the shared `ADMIN_API_SECRET` (a real secret).
 *
 * The user id alone leaks via JWT `sub`, Clerk URLs, and org-member listings,
 * so on its own it is a bearer-of-an-identifier, not proof of identity. The
 * shared secret is held only by the API and this server-side proxy and never
 * reaches the browser (`server-only` import + no `NEXT_PUBLIC_` prefix),
 * mirroring the existing `MG_INTERNAL_PROVISION_TOKEN` pattern.
 *
 * The secret is read at call time. When `ADMIN_API_SECRET` is unset the
 * header is omitted, and the backend `AdminGuard` fails closed (403) — the
 * admin surface is never reachable on the user id alone.
 */
export function adminApiHeaders(userId: string): Record<string, string> {
  const headers: Record<string, string> = { "X-Admin-User-ID": userId };
  const secret = process.env.ADMIN_API_SECRET;
  if (secret) {
    headers["X-Admin-Secret"] = secret;
  }
  return headers;
}
