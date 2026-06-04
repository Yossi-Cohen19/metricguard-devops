package handler

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/stripe/stripe-go/v82"
)

// Plan 4 Phase 3 Inc 13.8 — Stripe webhook drought test trigger.
//
// POST /api/v1/admin/test-stripe-webhook is an admin-only diagnostic that
// proves the Stripe → MetricGuard webhook pipeline still works. It does
// this by creating a real SetupIntent in test mode against Stripe's API;
// Stripe's webhook then fires `setup_intent.created` back at
// /api/v1/webhooks/stripe, which writes an audit row into
// processed_stripe_events. The frontend Settings drought widget reads
// that audit-row insert as the success signal.
//
// Test surface (no real Stripe call ever leaves this test process):
//
//   1. Missing STRIPE_SECRET_KEY → 502 with {"error":"stripe_unreachable",
//      "hint":...} so the frontend's existing degradation path renders
//      the same UX as a Stripe outage.
//   2. Stripe returns a 5xx / connection failure → 502 with the same
//      stripe_unreachable code.
//   3. Stripe returns 200 with a SetupIntent → 200 with
//      {"ok":true, "event_type":"setup_intent.created", "event_id":"si_...",
//       "stripe_reachable":true}.
//   4. Body is ignored (POST with arbitrary JSON does not change the
//      outcome — the trigger has no parameters).

// adminStripeTestHandler builds a BillingHandler with a stub trigger so
// no real Stripe network call is ever made. The trigger fn returns a
// (eventID, err) tuple — the test sets either based on the scenario.
//
// NB: tests must NOT touch the package-global stripe.Key because the
// real billing tests share that state.
func adminStripeTestHandler(t *testing.T, triggerFn func(ctx context.Context) (string, error)) *BillingHandler {
	t.Helper()
	h := &BillingHandler{
		log:               slog.New(slog.NewTextHandler(io.Discard, nil)),
		stripeTestTrigger: triggerFn,
	}
	return h
}

func doPostTestStripe(t *testing.T, h *BillingHandler) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/test-stripe-webhook", strings.NewReader("{}"))
	rec := httptest.NewRecorder()
	h.TestStripeWebhook(rec, req)
	return rec
}

func TestTestStripeWebhook_MissingKeyReturns502(t *testing.T) {
	// Clear the env-key so the default trigger sees the "no key" path,
	// even though the handler uses the injected trigger.
	prev := os.Getenv("STRIPE_SECRET_KEY")
	_ = os.Setenv("STRIPE_SECRET_KEY", "")
	t.Cleanup(func() { _ = os.Setenv("STRIPE_SECRET_KEY", prev) })

	// Inject a trigger that reports the same shape the default would.
	h := adminStripeTestHandler(t, func(ctx context.Context) (string, error) {
		return "", errStripeKeyMissing
	})

	rec := doPostTestStripe(t, h)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("missing key: got %d body=%s, want 502", rec.Code, rec.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if body["error"] != "stripe_unreachable" {
		t.Fatalf("error: got %v want stripe_unreachable; body=%s", body["error"], rec.Body.String())
	}
	if _, ok := body["hint"]; !ok {
		t.Fatalf("response missing hint key; body=%s", rec.Body.String())
	}
}

func TestTestStripeWebhook_StripeErrorReturns502(t *testing.T) {
	// Simulate Stripe returning a 5xx via the injected trigger.
	h := adminStripeTestHandler(t, func(ctx context.Context) (string, error) {
		return "", &stripe.Error{
			HTTPStatusCode: http.StatusInternalServerError,
			Code:           "api_error",
			Msg:            "the stripe service is having a bad day",
		}
	})

	rec := doPostTestStripe(t, h)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("stripe 5xx: got %d body=%s, want 502", rec.Code, rec.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if body["error"] != "stripe_unreachable" {
		t.Fatalf("error: got %v want stripe_unreachable", body["error"])
	}
}

func TestTestStripeWebhook_NetworkErrorReturns502(t *testing.T) {
	// Simulate a connection failure (context deadline / DNS / etc.).
	h := adminStripeTestHandler(t, func(ctx context.Context) (string, error) {
		return "", errors.New("dial tcp api.stripe.com:443: i/o timeout")
	})

	rec := doPostTestStripe(t, h)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("network err: got %d body=%s, want 502", rec.Code, rec.Body.String())
	}
}

func TestTestStripeWebhook_SuccessReturns200(t *testing.T) {
	h := adminStripeTestHandler(t, func(ctx context.Context) (string, error) {
		return "si_test_admin_trigger", nil
	})

	rec := doPostTestStripe(t, h)
	if rec.Code != http.StatusOK {
		t.Fatalf("success: got %d body=%s, want 200", rec.Code, rec.Body.String())
	}
	var body struct {
		OK              bool   `json:"ok"`
		EventType       string `json:"event_type"`
		EventID         string `json:"event_id"`
		StripeReachable bool   `json:"stripe_reachable"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if !body.OK {
		t.Fatalf("ok=false; body=%s", rec.Body.String())
	}
	if body.EventID != "si_test_admin_trigger" {
		t.Fatalf("event_id: got %q want si_test_admin_trigger", body.EventID)
	}
	if body.EventType != "setup_intent.created" {
		t.Fatalf("event_type: got %q want setup_intent.created", body.EventType)
	}
	if !body.StripeReachable {
		t.Fatalf("stripe_reachable=false on success; body=%s", rec.Body.String())
	}
}

func TestTestStripeWebhook_DefaultTriggerHandlesMissingKey(t *testing.T) {
	// The default trigger (when stripeTestTrigger is nil) must
	// gracefully report errStripeKeyMissing when STRIPE_SECRET_KEY is
	// empty, so a production deploy with the key not yet wired returns
	// 502 stripe_unreachable rather than panicking or sending a Stripe
	// call with key="".
	prev := os.Getenv("STRIPE_SECRET_KEY")
	_ = os.Setenv("STRIPE_SECRET_KEY", "")
	t.Cleanup(func() { _ = os.Setenv("STRIPE_SECRET_KEY", prev) })

	h := &BillingHandler{
		log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		// stripeTestTrigger left nil intentionally — exercises default.
	}
	rec := doPostTestStripe(t, h)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("default w/no key: got %d body=%s, want 502", rec.Code, rec.Body.String())
	}
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body["error"] != "stripe_unreachable" {
		t.Fatalf("default w/no key: error=%v want stripe_unreachable", body["error"])
	}
}
