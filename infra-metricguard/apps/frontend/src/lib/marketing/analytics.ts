/**
 * First-party analytics event scaffold for the marketing site.
 * Event names are frozen here so Plan 3 Increments 2-8 can fire them
 * without each PR re-deciding strings. Payload follows Spec 3 §9.
 *
 * Wired to PostHog (Yossi decision 2026-06-01). Routes to
 * window.posthog.capture when available; no-ops server-side or when
 * the PostHog script hasn't loaded (e.g. NEXT_PUBLIC_POSTHOG_KEY unset
 * in dev/test). Never throws.
 */
export const MARKETING_EVENT_NAMES = [
  'hero_xray_tab_switch',
  'hero_dollar_glow_fired',
  'hero_cta_click',
  'roi_snapshot_input_change',
  'pricing_billing_toggle',
  'pricing_roi_breakeven_reached',
  'pricing_faq_open',
  'faq_audience_toggle',
  'faq_persona_cta_click',
  'faq_cross_audience_link_copy',
  'docs_search_query',
  'docs_search_cmdk_open',
  'docs_copy_button_click',
] as const;

export type MarketingEventName = (typeof MARKETING_EVENT_NAMES)[number];

interface PostHogLike {
  capture: (event: string, properties?: Record<string, unknown>) => void;
}

declare global {
  interface Window {
    posthog?: PostHogLike;
  }
}

/**
 * Fire a marketing analytics event via PostHog. Adapter API; no-op when
 * posthog isn't loaded (dev without NEXT_PUBLIC_POSTHOG_KEY, SSR, test).
 */
export function emitMarketingEvent(
  name: MarketingEventName,
  data?: Record<string, unknown>,
): void {
  if (typeof window === 'undefined') return;
  const ph = (window as Window).posthog;
  if (!ph || typeof ph.capture !== 'function') return;
  try {
    ph.capture(name, data);
  } catch {
    // never let analytics crash a page
  }
}
