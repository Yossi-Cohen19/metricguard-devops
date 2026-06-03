'use client';

/**
 * Marketing-site analytics mount. Initializes PostHog when
 * NEXT_PUBLIC_POSTHOG_KEY is set; otherwise no-ops cleanly so dev/test
 * builds never error. Mounted once via PublicLayout for the whole
 * (public)/* subtree.
 */
import { useEffect } from 'react';
import posthog from 'posthog-js';

export function MarketingAnalytics() {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key) return;
    if ((window as Window).posthog) return; // already initialized
    // EU deployments: set NEXT_PUBLIC_POSTHOG_HOST=https://eu.i.posthog.com
    posthog.init(key, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com',
      capture_pageview: false, // explicit events only per Spec 3 §9
      capture_pageleave: false,
      autocapture: false,
      // rank=78: PII hardening defaults. mask_personal_data_properties
      // strips email/phone/IP from autocapture surfaces (defense-in-depth
      // even though autocapture is off). persistence:'memory' keeps the
      // distinct_id and consent flags out of cookies/localStorage until
      // a consent banner explicitly upgrades it. opt_out_capturing_by_default
      // means a fresh visitor is OPT-OUT until they consent — required for
      // GDPR/EU visitors. sanitize_properties truncates any free-text query
      // field over 64 chars so a PII-bearing search string never lands in
      // PostHog's event store.
      mask_personal_data_properties: true,
      persistence: 'memory',
      opt_out_capturing_by_default: true,
      sanitize_properties: (properties: Record<string, unknown>) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(properties)) {
          if (typeof v === 'string' && v.length > 64) {
            out[k] = '[truncated]';
          } else {
            out[k] = v;
          }
        }
        return out;
      },
    });
    (window as Window).posthog = posthog as unknown as Window['posthog'];
  }, []);

  return null;
}
