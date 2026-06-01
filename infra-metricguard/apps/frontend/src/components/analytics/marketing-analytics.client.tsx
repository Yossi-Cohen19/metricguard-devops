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
    if (typeof window === 'undefined') return;
    if ((window as Window).posthog) return; // already initialized
    posthog.init(key, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com',
      capture_pageview: true,
      capture_pageleave: true,
      autocapture: false, // explicit events only — keeps payload tight
    });
    (window as Window).posthog = posthog as unknown as Window['posthog'];
  }, []);

  return null;
}
