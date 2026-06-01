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
    });
    (window as Window).posthog = posthog as unknown as Window['posthog'];
  }, []);

  return null;
}
