// P5-ADMIN-007 (Batch C1): pure classifier for the Webhook Activity card's
// drought alarm. `processed_stripe_events` records only successful events, so a
// long silence is the read-only signal that the Stripe webhook may be down.
// `now` is injected so the classification is unit-testable.

export interface WebhookDrought {
  hasEvents: boolean;
  silenceMs: number;
  isDrought: boolean;
}

export function webhookDroughtStatus(
  lastEventAt: string | null,
  nowMs: number,
  thresholdHours = 24,
): WebhookDrought {
  if (!lastEventAt) {
    return { hasEvents: false, silenceMs: 0, isDrought: false };
  }
  const last = new Date(lastEventAt).getTime();
  const silenceMs = Math.max(0, nowMs - last);
  return {
    hasEvents: true,
    silenceMs,
    isDrought: silenceMs > thresholdHours * 3600_000,
  };
}
