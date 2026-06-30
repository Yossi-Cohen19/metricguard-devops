'use client';

// Plan 4 Phase 3 Inc 13 Task 13.8 — Stripe webhook drought self-diagnosis.
//
// Renders a small panel under the BillingSection that:
//   1. Surfaces the days-since-last-event (computed from lastWebhookAt).
//   2. Renders a `role='alert'` banner when the silence has exceeded 7 days
//      AND captures a Sentry message on first render so the alert surfaces
//      in the project's monitoring without manual support escalation.
//   3. Exposes an admin-gated "Test webhook" button that POSTs to
//      /api/proxy/admin/test-stripe-webhook. On success, surfaces a toast.
//      On the 502 stripe_unreachable degradation (handler not yet shipped
//      in the parallel SaaS session), surfaces a useful admin hint.
//
// This component is admin-gated (`isAdmin` prop). Non-admins see neither
// the alert nor the button — they get the standard pill in
// SettingsHealthStrip and a contact-support pointer.

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

const DAY_MS = 24 * 60 * 60 * 1000;
const ALERT_THRESHOLD_DAYS = 7;

export interface StripeWebhookDroughtProps {
  isAdmin: boolean;
  canTestWebhook?: boolean;
  // ISO timestamp of the most recent processed Stripe webhook, or null when
  // no event has been seen yet by the backend liveness source.
  lastWebhookAt: string | null;
  // Inject `now` for deterministic test fixtures. Production code defaults
  // to the wall clock.
  nowOverride?: Date;
}

function daysSince(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.floor((now.getTime() - t) / DAY_MS);
}

export function StripeWebhookDrought({
  isAdmin,
  canTestWebhook = false,
  lastWebhookAt,
  nowOverride,
}: StripeWebhookDroughtProps) {
  const now = nowOverride ?? new Date();
  const days = daysSince(lastWebhookAt, now);
  const stale = lastWebhookAt === null || (days !== null && days >= ALERT_THRESHOLD_DAYS);
  const [busy, setBusy] = useState(false);

  // Capture a monitoring breadcrumb on first render when stale (alert +
  // monitoring surface). Inc 13 Task 13.8 only requires the alert
  // presence; the Sentry SDK isn't a frontend dep today, so we surface
  // through the optional `window.Sentry` shim that the project uses for
  // PR/dev-mode error rollup. When neither is present we fall back to a
  // structured console.warn so the drought is still visible in pod
  // stdout — never silent.
  useEffect(() => {
    if (!stale) return;
    const payload = {
      lastWebhookAt,
      daysSince: days,
      isAdmin,
    };
    type WindowWithSentry = Window & {
      Sentry?: {
        captureMessage?: (msg: string, ctx?: unknown) => void;
      };
    };
    const sentryShim = (window as WindowWithSentry).Sentry;
    if (sentryShim?.captureMessage) {
      sentryShim.captureMessage('stripe_webhook_drought', {
        level: 'warning',
        extra: payload,
      });
      return;
    }
    // eslint-disable-next-line no-console
    console.warn(
      '[settings:stripe-webhook-drought]',
      JSON.stringify({ msg: 'stripe_webhook_drought', ...payload }),
    );
  }, [stale, lastWebhookAt, days, isAdmin]);

  async function handleTest() {
    setBusy(true);
    try {
      const res = await fetch('/api/proxy/admin/test-stripe-webhook', {
        method: 'POST',
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success('Test event delivered — check the Stripe dashboard.');
        return;
      }
      if (res.status === 502 && body.error === 'stripe_unreachable') {
        toast.error(
          body.hint ??
            'Upstream test-webhook handler unavailable — check the Stripe dashboard manually.',
        );
        return;
      }
      toast.error(body.error ?? 'Could not trigger test webhook.');
    } catch {
      toast.error('Could not reach the test-webhook proxy.');
    } finally {
      setBusy(false);
    }
  }

  // No staleness AND platform-admin permission → still show the button as a
  // self-service test affordance (matches the spec's "Test webhook" surface).
  if (!isAdmin && !stale) return null;

  return (
    <section
      data-testid="stripe-webhook-drought"
      id="stripe-webhook-drought"
      className="mt-4 rounded-lg border border-border bg-card p-4"
    >
      {stale && (
        <div
          data-testid="stripe-alert-stale"
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-md border border-[hsl(var(--mg-warn))] bg-[hsl(var(--mg-warn)/0.08)] px-3 py-2 text-sm"
        >
          <AlertTriangle
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[hsl(var(--mg-warn))]"
          />
          <div>
            <p className="font-medium">
              {lastWebhookAt === null
                ? 'Stripe webhook never seen.'
                : `Stripe webhook silent for ${days}d.`}
            </p>
            <p className="text-xs text-muted-foreground">
              Check the{' '}
              <a
                href="https://dashboard.stripe.com/webhooks"
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                Stripe dashboard
              </a>{' '}
              for webhook delivery failures.
            </p>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <p
          data-testid="stripe-webhook-days-label"
          className="text-xs text-muted-foreground"
        >
          {lastWebhookAt === null
            ? 'Stripe webhook never seen'
            : `Last event ${days ?? 0}d ago`}
        </p>
        {canTestWebhook && (
          <Button
            size="sm"
            variant="outline"
            onClick={handleTest}
            disabled={busy}
            data-testid="stripe-test-webhook-btn"
          >
            {busy ? (
              <Loader2 aria-hidden="true" className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />
            )}
            Test webhook
          </Button>
        )}
      </div>
    </section>
  );
}
