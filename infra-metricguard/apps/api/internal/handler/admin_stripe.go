package handler

import (
	"context"
	"errors"
	"net/http"
	"os"
	"time"

	"github.com/stripe/stripe-go/v82"
	"github.com/stripe/stripe-go/v82/setupintent"
)

// Plan 4 Phase 3 Inc 13.8 — Stripe webhook drought test trigger.
//
// The frontend Settings page has an admin-only "Test webhook" button that
// proves the Stripe → MetricGuard webhook pipeline still works. Without
// this endpoint the button graceful-degrades to a 502 stripe_unreachable
// (frontend proxy commit bc9658c4d). With this endpoint shipped, pressing
// the button creates a real test-mode SetupIntent against Stripe's API;
// Stripe in turn fires `setup_intent.created` back at our existing
// /api/v1/webhooks/stripe handler, which inserts a processed_stripe_events
// audit row — the success signal the dashboard reads.
//
// Failure modes that must surface as the same 502 stripe_unreachable
// envelope the frontend already handles:
//   - STRIPE_SECRET_KEY empty in the API pod env (mis-deployed)
//   - Stripe returning a 5xx
//   - Connection timeout / DNS / TLS handshake failure
//   - Round-trip exceeds the configured timeout
//
// On success the response is {"ok":true, "event_type":"setup_intent.created",
// "event_id":"si_...", "stripe_reachable":true} — the event_id matches the
// Stripe webhook envelope's `data.object.id` so admins can correlate the
// trigger call with the corresponding processed_stripe_events row.

// errStripeKeyMissing is returned by the default trigger when
// STRIPE_SECRET_KEY is empty. The handler maps it to 502 stripe_unreachable
// (NOT a misconfigured-server 500) because the frontend's degradation path
// already handles 502 — surfacing 500 would break the existing UX.
var errStripeKeyMissing = errors.New("STRIPE_SECRET_KEY not configured")

// stripeTestEventDefault creates a real test-mode SetupIntent against
// Stripe's API and returns its ID, so the corresponding
// setup_intent.created webhook round-trips back through
// /api/v1/webhooks/stripe. Used by TestStripeWebhook below when no
// override is wired (production path).
//
// The function reads STRIPE_SECRET_KEY at call time (rather than at
// handler-construction time) because the package-global stripe.Key is
// set in main.go and the BillingHandler doesn't carry a per-call ref.
// Reading the env each call also means a future rotation lands without
// a process restart.
func stripeTestEventDefault(ctx context.Context) (string, error) {
	if os.Getenv("STRIPE_SECRET_KEY") == "" && stripe.Key == "" {
		return "", errStripeKeyMissing
	}

	// Detached short timeout — Stripe's median p99 latency for
	// /v1/setup_intents is <1s; 8s is generous and keeps the admin
	// button responsive even when the upstream is degraded.
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	params := &stripe.SetupIntentParams{
		// Empty payment_method_types omits the field, letting Stripe
		// default to ["card"]; using "card" explicitly is the canonical
		// minimal SetupIntent.
		PaymentMethodTypes: []*string{stripe.String("card")},
		// Description identifies the admin-trigger origin in the Stripe
		// dashboard so a future auditor can distinguish synthetic test
		// fires from real customer setups.
		Description: stripe.String("MetricGuard admin webhook test trigger"),
	}
	params.AddMetadata("source", "metricguard_admin_test_webhook")
	params.Context = cctx

	si, err := setupintent.New(params)
	if err != nil {
		return "", err
	}
	if si == nil {
		// Defensive — stripe-go should never return (nil, nil) but if
		// it does, treat it the same as an unreachable upstream.
		return "", errors.New("stripe returned nil SetupIntent without error")
	}
	return si.ID, nil
}

// TestStripeWebhook is the admin-only trigger that proves Stripe → MG
// webhook delivery still works.
//
// POST /api/v1/admin/test-stripe-webhook
//
// Returns:
//   - 200 {"ok":true, "event_type":"setup_intent.created", "event_id":"si_...",
//     "stripe_reachable":true} on success
//   - 502 {"error":"stripe_unreachable", "hint":"..."} on any failure
//     mode (missing key, Stripe 5xx, network error). Matches the existing
//     frontend graceful-degradation contract.
//
// The body of the POST is intentionally ignored — the trigger has no
// parameters. Future extensions (target event type, target org's
// customer ID, etc.) can add a body parser without breaking the existing
// empty-POST callers.
func (h *BillingHandler) TestStripeWebhook(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	trigger := h.stripeTestTrigger
	if trigger == nil {
		trigger = stripeTestEventDefault
	}

	eventID, err := trigger(ctx)
	if err != nil {
		// All failure modes collapse to the same 502 stripe_unreachable
		// envelope so the frontend's existing degradation path renders
		// the right UX. The detailed error stays in the structured log
		// for ops.
		hint := "Stripe webhook trigger failed — verify Stripe webhook in the Stripe dashboard."
		if errors.Is(err, errStripeKeyMissing) {
			hint = "STRIPE_SECRET_KEY is not configured in the API pod. Verify the deployment env-var."
			h.log.Warn("admin test-stripe-webhook: key missing")
		} else {
			h.log.Error("admin test-stripe-webhook: trigger failed", "error", err)
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"error": "stripe_unreachable",
			"hint":  hint,
		})
		return
	}

	h.log.Info("admin test-stripe-webhook: triggered",
		"event_type", "setup_intent.created",
		"event_id", eventID,
		"actor", r.Header.Get("X-Admin-User-ID"),
	)

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":               true,
		"event_type":       "setup_intent.created",
		"event_id":         eventID,
		"stripe_reachable": true,
	})
}
