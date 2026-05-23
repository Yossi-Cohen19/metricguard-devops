package handler

import (
	"bytes"
	"context"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	stripewebhook "github.com/stripe/stripe-go/v82/webhook"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/license"
)

const testWebhookSecret = "whsec_test_secret_for_signing"

// newBillingTestHandler builds a BillingHandler wired to the live test pool
// with a real signer + crypto and NO clerk/founder (the grace path never
// touches Clerk, and founder is nil-guarded). Skips if MG_TEST_DB_DSN unset.
func newBillingTestHandler(t *testing.T) (*BillingHandler, func()) {
	t.Helper()
	pool := b1TestPool(t)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	signer, err := license.GenerateDevSigner(log)
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	cr, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x44}, 32)}, "v1")
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}
	cfg := &config.Config{StripeWebhookSecret: testWebhookSecret, StripeIgnoreAPIVersionMismatch: true}
	h := NewBillingHandler(cfg, pool, log, nil, nil, signer, cr)
	return h, func() { pool.Close() }
}

// postSignedWebhook builds a Stripe-Signature header over payload and drives
// the Webhook handler, returning the recorder.
func postSignedWebhook(h *BillingHandler, payload []byte) *httptest.ResponseRecorder {
	ts := time.Now()
	sig := stripewebhook.ComputeSignature(ts, payload, testWebhookSecret)
	header := fmt.Sprintf("t=%d,v1=%s", ts.Unix(), hex.EncodeToString(sig))
	req := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/stripe", bytes.NewReader(payload))
	req.Header.Set("Stripe-Signature", header)
	rec := httptest.NewRecorder()
	h.Webhook(rec, req)
	return rec
}

// subscriptionDeletedGraceEvent returns a signed-payload-ready Stripe event
// envelope for customer.subscription.deleted with a FUTURE current_period_end
// (so the grace path fires: record grace_until + payment_status='canceled').
func subscriptionDeletedGraceEvent(eventID, orgID string, graceUnix int64) []byte {
	return []byte(fmt.Sprintf(`{
		"id": %q,
		"type": "customer.subscription.deleted",
		"data": {"object": {
			"id": "sub_test",
			"customer": "cus_test",
			"metadata": {"org_id": %q},
			"items": {"data": [{"current_period_end": %d}]}
		}}
	}`, eventID, orgID, graceUnix))
}

func seedEnterpriseOrg(t *testing.T, h *BillingHandler, org string) {
	t.Helper()
	ctx := context.Background()
	_, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id LIKE 'evt_test_%'`)
	_, _ = h.db.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = h.db.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := h.db.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'active')`,
		"k_"+org, org,
	); err != nil {
		t.Fatalf("seed enterprise %s: %v", org, err)
	}
	t.Cleanup(func() {
		_, _ = h.db.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = h.db.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

// TestWebhook_GraceRecorded_AtomicWithClaim proves a successful
// subscription.deleted (grace path) commits the idempotency claim AND the
// business write together: the processed_stripe_events row is present and the
// license carries grace_until + payment_status='canceled'.
func TestWebhook_GraceRecorded_AtomicWithClaim(t *testing.T) {
	h, done := newBillingTestHandler(t)
	defer done()
	ctx := context.Background()

	const org = "org_webhookgrace"
	const evt = "evt_test_grace_1"
	seedEnterpriseOrg(t, h, org)
	t.Cleanup(func() { _, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id = $1`, evt) })

	grace := time.Now().Add(20 * 24 * time.Hour).Unix()
	rec := postSignedWebhook(h, subscriptionDeletedGraceEvent(evt, org, grace))
	if rec.Code != http.StatusOK {
		t.Fatalf("Webhook: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}

	var claimCount int
	if err := h.db.QueryRow(ctx, `SELECT count(*) FROM processed_stripe_events WHERE event_id = $1`, evt).Scan(&claimCount); err != nil {
		t.Fatalf("claim count: %v", err)
	}
	if claimCount != 1 {
		t.Fatalf("processed_stripe_events rows for %s = %d, want 1", evt, claimCount)
	}

	var status, tier string
	var grUntil *time.Time
	if err := h.db.QueryRow(ctx,
		`SELECT payment_status, tier, grace_until FROM licenses WHERE org_id = $1`, org,
	).Scan(&status, &tier, &grUntil); err != nil {
		t.Fatalf("read license: %v", err)
	}
	if status != "canceled" {
		t.Fatalf("payment_status = %q, want canceled", status)
	}
	if tier != "enterprise" {
		t.Fatalf("tier = %q, want enterprise (grace keeps tier until sweep)", tier)
	}
	if grUntil == nil {
		t.Fatalf("grace_until is NULL, want set")
	}
}

// TestWebhook_DuplicateDelivery_NoDoubleProcess proves a redelivered event id
// (already committed) returns 200 duplicate and does not re-run the business
// write — the claim lives in the same committed tx, so ON CONFLICT sees it.
func TestWebhook_DuplicateDelivery_NoDoubleProcess(t *testing.T) {
	h, done := newBillingTestHandler(t)
	defer done()
	ctx := context.Background()

	const org = "org_webhookdup"
	const evt = "evt_test_dup_1"
	seedEnterpriseOrg(t, h, org)
	t.Cleanup(func() { _, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id = $1`, evt) })

	grace := time.Now().Add(20 * 24 * time.Hour).Unix()
	payload := subscriptionDeletedGraceEvent(evt, org, grace)

	if rec := postSignedWebhook(h, payload); rec.Code != http.StatusOK {
		t.Fatalf("first delivery: got %d want 200", rec.Code)
	}
	// Drift the stored state so a re-process would be observable.
	if _, err := h.db.Exec(ctx, `UPDATE licenses SET payment_status = 'active', grace_until = NULL WHERE org_id = $1`, org); err != nil {
		t.Fatalf("drift state: %v", err)
	}

	rec := postSignedWebhook(h, payload)
	if rec.Code != http.StatusOK {
		t.Fatalf("duplicate delivery: got %d want 200", rec.Code)
	}
	if got := rec.Body.String(); !bytes.Contains([]byte(got), []byte("duplicate")) {
		t.Fatalf("duplicate delivery body = %s, want duplicate ack", got)
	}
	// The drifted state must be untouched — the handler did not re-run.
	var status string
	if err := h.db.QueryRow(ctx, `SELECT payment_status FROM licenses WHERE org_id = $1`, org).Scan(&status); err != nil {
		t.Fatalf("read license: %v", err)
	}
	if status != "active" {
		t.Fatalf("payment_status = %q after duplicate, want active (handler must not re-run)", status)
	}
}

// TestWebhook_HandlerError_RollsBackClaim proves the give-it-away fix: when a
// handler fails mid-transaction the rollback un-claims the event AND undoes
// the partial business write atomically — there is no path that deletes a
// committed idempotency row or leaves a half-applied write. Exercises the
// real claimEvent on the live pool and the same rollback the Webhook relies
// on (defer tx.Rollback on handleErr).
func TestWebhook_HandlerError_RollsBackClaim(t *testing.T) {
	h, done := newBillingTestHandler(t)
	defer done()
	ctx := context.Background()

	const org = "org_webhookfail"
	const evt = "evt_test_fail_1"
	seedEnterpriseOrg(t, h, org)
	t.Cleanup(func() { _, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id = $1`, evt) })

	tx, err := h.db.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	// Claim the event in the tx (as Webhook does).
	claimed, err := h.claimEvent(ctx, tx, evt, "customer.subscription.deleted")
	if err != nil || !claimed {
		_ = tx.Rollback(ctx)
		t.Fatalf("claimEvent: claimed=%v err=%v", claimed, err)
	}
	// Partial business write in the same tx.
	if _, err := tx.Exec(ctx, `UPDATE licenses SET payment_status = 'canceled' WHERE org_id = $1`, org); err != nil {
		_ = tx.Rollback(ctx)
		t.Fatalf("partial write: %v", err)
	}
	// Simulate a handler error: the Webhook's deferred Rollback fires.
	if err := tx.Rollback(ctx); err != nil {
		t.Fatalf("rollback: %v", err)
	}

	// The claim must be gone (no committed idempotency row to strand a retry).
	var claimCount int
	if err := h.db.QueryRow(ctx, `SELECT count(*) FROM processed_stripe_events WHERE event_id = $1`, evt).Scan(&claimCount); err != nil {
		t.Fatalf("claim count: %v", err)
	}
	if claimCount != 0 {
		t.Fatalf("processed_stripe_events rows for %s = %d after rollback, want 0", evt, claimCount)
	}
	// The partial write must be reverted (still 'active').
	var status string
	if err := h.db.QueryRow(ctx, `SELECT payment_status FROM licenses WHERE org_id = $1`, org).Scan(&status); err != nil {
		t.Fatalf("read license: %v", err)
	}
	if status != "active" {
		t.Fatalf("payment_status = %q after rollback, want active (write must revert with the claim)", status)
	}
}

// subscriptionUpdatedActiveEvent returns a signed-payload-ready
// customer.subscription.updated envelope with status=active and
// cancel_at_period_end=false (the un-cancel / re-subscribe path).
func subscriptionUpdatedActiveEvent(eventID, orgID string) []byte {
	return []byte(fmt.Sprintf(`{
		"id": %q,
		"type": "customer.subscription.updated",
		"data": {"object": {
			"id": "sub_test",
			"status": "active",
			"cancel_at_period_end": false,
			"customer": "cus_test",
			"metadata": {"org_id": %q}
		}}
	}`, eventID, orgID))
}

// checkoutCompletedSubEvent returns a signed-payload-ready
// checkout.session.completed envelope for a (non-credits) subscription
// upgrade — routes to handleSubscriptionUpgrade.
func checkoutCompletedSubEvent(eventID, orgID string) []byte {
	return []byte(fmt.Sprintf(`{
		"id": %q,
		"type": "checkout.session.completed",
		"data": {"object": {
			"id": "cs_test",
			"customer": "cus_test",
			"metadata": {"org_id": %q}
		}}
	}`, eventID, orgID))
}

// seedEnterpriseGraceOrg seeds an enterprise row already mid-cancellation:
// payment_status='canceled' with a LAPSED grace_until (so the demotion danger
// is concrete — SweepExpiredGrace would demote it if the re-subscribe handler
// fails to clear the grace fields).
func seedEnterpriseGraceOrg(t *testing.T, h *BillingHandler, org string) {
	t.Helper()
	ctx := context.Background()
	// Self-healing like seedEnterpriseOrg: clear any leftover test-event
	// claims so a re-run posts a fresh (non-duplicate) webhook. Without this,
	// a prior run's processed_stripe_events row makes the re-subscribe webhook
	// a 200-duplicate no-op and the seeded canceled row is never cleared.
	_, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id LIKE 'evt_test_%'`)
	_, _ = h.db.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = h.db.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := h.db.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, grace_until)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, 'canceled', now()-interval '1 hour')`,
		"k_"+org, org,
	); err != nil {
		t.Fatalf("seed enterprise+grace %s: %v", org, err)
	}
	t.Cleanup(func() {
		_, _ = h.db.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = h.db.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

// assertActiveNoGraceNotDemoted asserts the row is back to active with grace
// cleared, then runs SweepExpiredGrace and asserts it is NOT demoted.
func assertActiveNoGraceNotDemoted(t *testing.T, h *BillingHandler, org string) {
	t.Helper()
	ctx := context.Background()
	var status, tier string
	var grUntil *time.Time
	if err := h.db.QueryRow(ctx,
		`SELECT payment_status, tier, grace_until FROM licenses WHERE org_id = $1`, org,
	).Scan(&status, &tier, &grUntil); err != nil {
		t.Fatalf("read license: %v", err)
	}
	if status != "active" {
		t.Fatalf("payment_status = %q after re-subscribe, want active", status)
	}
	if grUntil != nil {
		t.Fatalf("grace_until = %v after re-subscribe, want NULL", grUntil)
	}
	if tier != "enterprise" {
		t.Fatalf("tier = %q after re-subscribe, want enterprise", tier)
	}
	// The sweeper must now leave the renewed org alone.
	h.SweepExpiredGrace(ctx)
	if err := h.db.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1`, org).Scan(&tier); err != nil {
		t.Fatalf("read tier post-sweep: %v", err)
	}
	if tier != "enterprise" {
		t.Fatalf("tier = %q after sweep, want enterprise (renewed org must NOT be demoted)", tier)
	}
}

// TestWebhook_ResubscribeViaUpdate_ClearsGraceAndSurvivesSweep is the Gate-B
// regression: an enterprise org mid-grace that re-subscribes via an active
// subscription.updated must have its canceled/grace state cleared, and the
// grace sweeper must not subsequently demote it.
func TestWebhook_ResubscribeViaUpdate_ClearsGraceAndSurvivesSweep(t *testing.T) {
	h, done := newBillingTestHandler(t)
	defer done()
	ctx := context.Background()

	const org = "org_resub_update"
	const evt = "evt_test_resub_upd"
	seedEnterpriseGraceOrg(t, h, org)
	t.Cleanup(func() { _, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id = $1`, evt) })

	rec := postSignedWebhook(h, subscriptionUpdatedActiveEvent(evt, org))
	if rec.Code != http.StatusOK {
		t.Fatalf("subscription.updated: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}
	assertActiveNoGraceNotDemoted(t, h, org)
}

// TestWebhook_ResubscribeViaCheckout_ClearsGraceAndSurvivesSweep covers the
// other re-subscribe entry point: a fresh checkout.session.completed for an
// org still on the enterprise row mid-grace must clear the cancellation
// (handleSubscriptionUpgrade renewal path) rather than no-op as a duplicate.
func TestWebhook_ResubscribeViaCheckout_ClearsGraceAndSurvivesSweep(t *testing.T) {
	h, done := newBillingTestHandler(t)
	defer done()
	ctx := context.Background()

	const org = "org_resub_checkout"
	const evt = "evt_test_resub_co"
	seedEnterpriseGraceOrg(t, h, org)
	t.Cleanup(func() { _, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id = $1`, evt) })

	rec := postSignedWebhook(h, checkoutCompletedSubEvent(evt, org))
	if rec.Code != http.StatusOK {
		t.Fatalf("checkout.session.completed: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}
	assertActiveNoGraceNotDemoted(t, h, org)
}
