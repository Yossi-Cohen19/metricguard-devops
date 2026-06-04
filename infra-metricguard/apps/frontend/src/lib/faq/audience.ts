/**
 * Audience resolver for /faq — Spec §6.1 + Task 5.7 (GAP 4).
 *
 * Three audiences (Task 5.7): everyone (default), developer, manager. URL is
 * the source of truth on first paint (RSC reads searchParams); on the client
 * AudienceToggle WRITES localStorage to match the URL so subsequent visits
 * without a query string fall back to the user's last choice via the
 * client-side mount-hook (in audience-toggle.client.tsx).
 *
 * Share URL form is `?audience=everyone|developer|manager` (long form). The
 * legacy short alias `dev` is still ACCEPTED by audienceFromString for
 * backwards-compat with previously-shared links and CrossAudienceNudge.
 */
export const AUDIENCES = ['everyone', 'developer', 'manager'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const DEFAULT_AUDIENCE: Audience = 'everyone';
export const STORAGE_KEY = 'mg-faq-audience';

/** URL shareable forms map to canonical Audience values. */
const URL_ALIASES: Record<string, Audience> = {
  everyone: 'everyone',
  developer: 'developer',
  dev: 'developer',
  manager: 'manager',
};

export function isAudience(value: unknown): value is Audience {
  return typeof value === 'string' && (AUDIENCES as readonly string[]).includes(value);
}

export function audienceFromString(value: string | undefined | null): Audience | null {
  if (!value) return null;
  return URL_ALIASES[value] ?? null;
}

export type FaqSearchParams = Record<string, string | string[] | undefined>;

export function resolveAudienceFromSearchParams(
  searchParams: FaqSearchParams,
): Audience {
  const raw = searchParams.audience;
  const first = Array.isArray(raw) ? raw[0] : raw;
  return audienceFromString(first) ?? DEFAULT_AUDIENCE;
}
