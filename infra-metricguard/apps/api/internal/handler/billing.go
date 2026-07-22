package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stripe/stripe-go/v82"
	portalsession "github.com/stripe/stripe-go/v82/billingportal/session"
	checkoutsession "github.com/stripe/stripe-go/v82/checkout/session"
	stripewebhook "github.com/stripe/stripe-go/v82/webhook"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
	"github.com/metricguard/api/internal/metrics"
)

// webhookBodyMaxBytes caps the Stripe webhook body.
//
// G2-Issue-9: pre-S30 the cap was 65536 bytes. Stripe's invoice.* events
// for customers with many line items (metered billing, multi-subscription,
// usage-based add-ons) routinely exceed 64KB — 413 → Stripe retries → DLQ.
// Stripe documents events up to ~5MB; 1MiB is generous for the realistic
// distribution while still bounding the parser buffer.
const webhookBodyMaxBytes = 1 << 20

// BillingHandler manages Stripe checkout, portal, and webhook events.
type BillingHandler struct {
	cfg     *config.Config
	db      *pgxpool.Pool
	log     *slog.Logger
	clerk   *integration.ClerkClient
	founder *integration.FounderAlerts
	signer  *license.Signer
	cr      *crypto.Crypto // envelope crypto for jwt_token at rest (B-1)

	// stripeTestTrigger overrides the Stripe call used by
	// TestStripeWebhook (Plan 4 Phase 3 Inc 13.8). Production leaves it
	// nil so the handler falls through to stripeTestEventDefault, which
	// creates a real test-mode SetupIntent. Tests inject a stub so no
	// real Stripe call ever leaves the test process.
	stripeTestTrigger func(ctx context.Context) (string, error)
}

// NewBillingHandler creates a new BillingHandler.
//
// G2-Issue-18: stripe.Key is set once in main() before this constructor
// runs — pre-S30 the constructor itself mutated the process-global,
// silently overriding the global if a test constructed two handlers
// with different configs. The package-global mutation is gone from
// here.
func NewBillingHandler(cfg *config.Config, db *pgxpool.Pool, log *slog.Logger, clerk *integration.ClerkClient, founder *integration.FounderAlerts, signer *license.Signer, cr *crypto.Crypto) *BillingHandler {
	return &BillingHandler{cfg: cfg, db: db, log: log, clerk: clerk, founder: founder, signer: signer, cr: cr}
}

// CreateCheckout creates a Stripe Checkout session for PRO upgrade.
// POST /api/v1/billing/checkout
func (h *BillingHandler) CreateCheckout(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	params := &stripe.CheckoutSessionParams{
		Mode: stripe.String(string(stripe.CheckoutSessionModeSubscription)),
		LineItems: []*stripe.CheckoutSessionLineItemParams{
			{
				Price:    stripe.String(h.cfg.StripePriceID),
				Quantity: stripe.Int64(1),
			},
		},
		SuccessURL: stripe.String(fmt.Sprintf("%s/settings?billing=success", h.cfg.FrontendURL)),
		CancelURL:  stripe.String(fmt.Sprintf("%s/settings?billing=cancelled", h.cfg.FrontendURL)),
	}
	params.AddMetadata("org_id", orgID)

	// G2-Issue-11: propagate org_id onto the underlying Subscription
	// object so customer.subscription.created / .updated events carry
	// it on sub.Metadata directly. Pre-S30 the metadata only lived on
	// the CheckoutSession; the subscription handlers fell back to a
	// stripe_customer_id lookup that could fail if events arrived out
	// of order (subscription.created before checkout.session.completed).
	params.SubscriptionData = &stripe.CheckoutSessionSubscriptionDataParams{}
	params.SubscriptionData.AddMetadata("org_id", orgID)

	s, err := checkoutsession.New(params)
	if err != nil {
		h.log.Error("stripe checkout creation failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create checkout session"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"url": s.URL})
}

// CreatePortal creates a Stripe Customer Portal session for the
// authenticated org.
//
// POST /api/v1/billing/portal
//
// G1-04: the pre-Sprint-29 handler trusted a `customer_id` body
// field — any caller with a valid X-License-Key could POST another
// org's `cus_...` and receive a Stripe-signed portal URL letting them
// view invoices, change payment method, and cancel the OTHER org's
// subscription. The customer ID is now derived server-side from the
// licenses row keyed by org_id (the orgID is injected into context
// by LicenseAuth and cannot be spoofed via headers). The request body
// is no longer read.
func (h *BillingHandler) CreatePortal(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var customerID string
	if err := h.db.QueryRow(ctx,
		`SELECT COALESCE(stripe_customer_id, '') FROM licenses WHERE org_id = $1 AND active = true LIMIT 1`,
		orgID,
	).Scan(&customerID); err != nil {
		// pgx.ErrNoRows or any other failure — treat as no Stripe
		// customer on file. We deliberately return 404 (not 500) so a
		// frontend never spins waiting for a portal URL that cannot
		// exist for this org.
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error": "no Stripe customer on file for this org — complete checkout first",
		})
		return
	}
	if customerID == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error": "no Stripe customer on file for this org — complete checkout first",
		})
		return
	}

	params := &stripe.BillingPortalSessionParams{
		Customer:  stripe.String(customerID),
		ReturnURL: stripe.String(fmt.Sprintf("%s/settings", h.cfg.FrontendURL)),
	}

	s, err := portalsession.New(params)
	if err != nil {
		h.log.Error("stripe portal creation failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create portal session"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"url": s.URL})
}

// CreateCreditCheckout creates a Stripe Checkout session for a credit bundle purchase.
// POST /api/v1/billing/credits/checkout
// Body: {"bundle": 10}
func (h *BillingHandler) CreateCreditCheckout(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	var req struct {
		Bundle int `json:"bundle"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	priceID := h.cfg.CreditBundlePriceID(req.Bundle)
	if priceID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": fmt.Sprintf("invalid bundle size %d; valid: 1, 5, 10, 25, 50", req.Bundle),
		})
		return
	}

	params := &stripe.CheckoutSessionParams{
		Mode: stripe.String(string(stripe.CheckoutSessionModePayment)),
		LineItems: []*stripe.CheckoutSessionLineItemParams{
			{
				Price:    stripe.String(priceID),
				Quantity: stripe.Int64(1),
			},
		},
		SuccessURL: stripe.String(fmt.Sprintf("%s/credits?purchase=success", h.cfg.FrontendURL)),
		CancelURL:  stripe.String(fmt.Sprintf("%s/credits?purchase=cancelled", h.cfg.FrontendURL)),
	}
	params.AddMetadata("org_id", orgID)
	params.AddMetadata("purchase_type", "credits")
	params.AddMetadata("bundle", fmt.Sprintf("%d", req.Bundle))

	s, err := checkoutsession.New(params)
	if err != nil {
		h.log.Error("stripe credit checkout creation failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to create checkout session"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"url": s.URL})
}

// Webhook handles Stripe webhook events.
// POST /api/v1/webhooks/stripe
//
// G2-Issue-2: at-least-once delivery is part of Stripe's webhook
// contract; the per-event-type idempotency reconstructions ("tier
// already enterprise, skip") leaked in three places pre-S30. The
// processed_stripe_events table (migration 014) is the single source
// of truth — INSERT-with-ON-CONFLICT-DO-NOTHING at handler entry,
// duplicate deliveries short-circuit to a 200 "duplicate".
//
// G2-Issue-7: pre-S30 the handler always returned 200 even when an
// inner handler errored — every transient DB blip silently dropped
// the event. Now the inner dispatch returns an error; on failure we
// roll back the processed_stripe_events row so Stripe's at-least-once
// retry can reprocess.
//
// G2-Issue-9: MaxBytesReader bumped to 1 MiB (see webhookBodyMaxBytes).
//
// G2-Issue-13: IgnoreAPIVersionMismatch defaults to false and is
// env-configurable. Pre-S30 it was hard-coded true, which silently
// nulled any renamed field across a Stripe API version bump.
func (h *BillingHandler) Webhook(w http.ResponseWriter, r *http.Request) {
	// Audit batch rank=28 — domain RED counter. event_type stays "unknown"
	// for outcomes that fail before signature verification (so we still
	// see a paged signal when Stripe spams bad payloads), and is replaced
	// by event.Type as soon as ConstructEventWithOptions succeeds.
	eventType := "unknown"
	outcome := "success"
	defer func() {
		metrics.StripeWebhookTotal.WithLabelValues(eventType, outcome).Inc()
	}()

	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, webhookBodyMaxBytes))
	if err != nil {
		outcome = "read_error"
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read body"})
		return
	}

	event, err := stripewebhook.ConstructEventWithOptions(body, r.Header.Get("Stripe-Signature"), h.cfg.StripeWebhookSecret, stripewebhook.ConstructEventOptions{
		IgnoreAPIVersionMismatch: h.cfg.StripeIgnoreAPIVersionMismatch,
	})
	if err != nil {
		outcome = "bad_signature"
		h.log.Warn("stripe webhook signature verification failed", "error", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid signature"})
		return
	}
	eventType = string(event.Type)

	// G2-Issue-2 / G2-Issue-7: claim the event.id AND run the business
	// write in ONE transaction. A fresh background context (not the
	// request's) so the chi 30-second router timeout cannot cancel a
	// half-done commit. If the handler fails, the deferred Rollback
	// un-claims the event atomically — Stripe's retry then re-processes
	// it — so no code path can ever delete a *committed* idempotency row
	// (the give-it-away root cause: the old delete-on-rollback could
	// strand a cancelled org on Enterprise when the grace UPDATE failed).
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		outcome = "db_unavailable"
		h.log.Error("stripe webhook begin tx failed", "error", err, "event_id", event.ID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db unavailable"})
		return
	}
	defer tx.Rollback(ctx)

	claimed, err := h.claimEvent(ctx, tx, event.ID, string(event.Type))
	if err != nil {
		outcome = "idempotency_error"
		h.log.Error("stripe webhook idempotency insert failed", "error", err, "event_id", event.ID)
		// 500 — Stripe will retry. Better to retry on DB unavailability
		// than swallow the event.
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "idempotency insert failed"})
		return
	}
	if !claimed {
		outcome = "duplicate"
		// Already processed by a prior committed delivery — 200 silences
		// Stripe's retry loop.
		h.log.Info("stripe webhook duplicate event ignored", "event_id", event.ID, "type", event.Type)
		writeJSON(w, http.StatusOK, map[string]string{"received": "duplicate"})
		return
	}

	// Dispatch. Each handler does all of its DB work on the shared tx and
	// returns (postCommit, err): postCommit holds the external side effects
	// (Clerk metadata PATCH, founder Slack pings) that must run only after
	// the durable commit, never inside the tx and never on a rolled-back
	// event. err drives 200-vs-500 — G2-Issue-7.
	var (
		postCommit func()
		handleErr  error
	)
	switch event.Type {
	case "checkout.session.completed":
		postCommit, handleErr = h.handleCheckoutCompleted(ctx, tx, event)
	case "customer.subscription.created":
		postCommit, handleErr = h.handleSubscriptionCreated(ctx, tx, event)
	case "customer.subscription.updated":
		postCommit, handleErr = h.handleSubscriptionUpdated(ctx, tx, event)
	case "customer.subscription.deleted":
		postCommit, handleErr = h.handleSubscriptionDeleted(ctx, tx, event)
	case "invoice.payment_failed":
		postCommit, handleErr = h.handleInvoicePaymentFailed(ctx, tx, event)
	case "invoice.payment_succeeded":
		postCommit, handleErr = h.handleInvoicePaymentSucceeded(ctx, tx, event)
	default:
		// `unhandled` is distinct from `success` so dashboards can flag a
		// growing tail of Stripe event types we are not yet processing.
		outcome = "unhandled"
		h.log.Debug("unhandled stripe event", "type", event.Type)
	}

	if handleErr != nil {
		outcome = "handler_error"
		// The deferred Rollback un-claims the event AND undoes any partial
		// business write atomically — Stripe's retry re-runs the whole unit.
		h.log.Error("stripe webhook handler failed", "event_id", event.ID, "type", event.Type, "error", handleErr)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal processing failed"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		outcome = "commit_error"
		// Commit failed → the claim is rolled back with the business write,
		// so Stripe's retry safely re-processes. 500 triggers that retry.
		h.log.Error("stripe webhook commit failed", "error", err, "event_id", event.ID, "type", event.Type)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}

	if postCommit != nil {
		postCommit()
	}

	writeJSON(w, http.StatusOK, map[string]string{"received": "true"})
}

// claimEvent claims a Stripe event.id by inserting into
// processed_stripe_events ON THE SHARED TX. Returns (true, nil) if this
// caller is the first to claim, (false, nil) if a prior committed delivery
// already holds the row (duplicate), or (false, err) on a DB error. Because
// the claim lives in the same transaction as the business write, a handler
// failure rolls the claim back for free — there is no separate delete path.
func (h *BillingHandler) claimEvent(ctx context.Context, tx pgx.Tx, eventID, eventType string) (bool, error) {
	var insertedID string
	err := tx.QueryRow(ctx,
		`INSERT INTO processed_stripe_events (event_id, event_type)
		 VALUES ($1, $2)
		 ON CONFLICT (event_id) DO NOTHING
		 RETURNING event_id`,
		eventID, eventType,
	).Scan(&insertedID)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func (h *BillingHandler) handleCheckoutCompleted(ctx context.Context, tx pgx.Tx, event stripe.Event) (func(), error) {
	var cs stripe.CheckoutSession
	if err := json.Unmarshal(event.Data.Raw, &cs); err != nil {
		return nil, fmt.Errorf("parse checkout.session: %w", err)
	}

	orgID := cs.Metadata["org_id"]
	if orgID == "" {
		// Per-event business-logic miss — retrying will not help. We
		// log and acknowledge so Stripe stops retrying.
		h.log.Error("checkout session missing org_id metadata", "session_id", cs.ID)
		return nil, nil
	}

	// Route by purchase type
	if cs.Metadata["purchase_type"] == "credits" {
		return h.handleCreditPurchase(ctx, tx, orgID, cs)
	}

	// Existing subscription upgrade flow
	return h.handleSubscriptionUpgrade(ctx, tx, orgID, cs)
}

// handleCreditPurchase records a credit bundle purchase and credits
// the wallet.
//
// G2-Issue-4: pre-S30 the handler ran SELECT-then-INSERT with the
// SELECT on the pool (not in the same transaction) and no UNIQUE
// constraint on credit_purchases.stripe_checkout_session — two
// concurrent webhook deliveries for the same session could both pass
// the SELECT and both INSERT. Migration 014 adds the UNIQUE; the
// handler is collapsed to INSERT-with-ON-CONFLICT-DO-NOTHING-RETURNING
// inside the same transaction as the wallet UPDATE. The
// processed_stripe_events guard at the top of Webhook (G2-Issue-2)
// closes the race upstream; this is the defense-in-depth layer.
func (h *BillingHandler) handleCreditPurchase(ctx context.Context, tx pgx.Tx, orgID string, cs stripe.CheckoutSession) (func(), error) {
	bundleStr := cs.Metadata["bundle"]
	var bundle int
	if _, err := fmt.Sscanf(bundleStr, "%d", &bundle); err != nil || bundle <= 0 {
		h.log.Error("invalid bundle in credit purchase metadata", "bundle", bundleStr, "org_id", orgID)
		return nil, nil
	}

	amountCents := int(cs.AmountTotal)

	// rank=40: cross-check cs.AmountTotal against the configured per-bundle
	// price. Stripe AmountTotal is integer cents, so an exact match is the
	// right policy here — any drift is a real misconfiguration (wrong price
	// ID, replayed older session, etc.) and crediting the wallet anyway would
	// give the customer free credits. expectedCents == 0 means
	// STRIPE_CREDIT_CENTS_{N} is unset (back-compat path for dev/staging that
	// hasn't backfilled the env yet — log a warning, but keep crediting).
	expectedCents := h.cfg.CreditBundleCents(bundle)
	verified := true
	if expectedCents > 0 && amountCents != expectedCents {
		verified = false
		h.log.Error("credit purchase amount drift — skipping wallet credit",
			"org_id", orgID, "session", cs.ID, "bundle", bundle,
			"expected_cents", expectedCents, "actual_cents", amountCents)
	} else if expectedCents == 0 {
		h.log.Warn("STRIPE_CREDIT_CENTS_N unset for bundle — amount drift check skipped",
			"org_id", orgID, "bundle", bundle, "actual_cents", amountCents)
	}

	// G2-Issue-4: ON CONFLICT (stripe_checkout_session) DO NOTHING.
	// If the row already exists, RETURNING is empty and we treat the
	// delivery as duplicate (the wallet UPDATE is skipped). The UNIQUE
	// constraint from migration 014 backs this guarantee. This per-row
	// belt is now redundant with the processed_stripe_events claim in the
	// same tx, but kept as defense-in-depth against a re-keyed event id.
	//
	// rank=40: verified=false rows are recorded so the admin Stripe-drift
	// view can surface them; the wallet UPDATE below is gated on verified.
	var insertedID string
	err := tx.QueryRow(ctx,
		`INSERT INTO credit_purchases (org_id, credits, amount_cents, stripe_checkout_session, verified)
		 VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (stripe_checkout_session) DO NOTHING
		 RETURNING id`,
		orgID, bundle, amountCents, cs.ID, verified,
	).Scan(&insertedID)
	if errors.Is(err, pgx.ErrNoRows) {
		// Duplicate delivery — already credited. The outer tx commits the
		// idempotency claim; no wallet update.
		h.log.Info("credit purchase already processed, skipping", "session", cs.ID)
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("log credit purchase: %w", err)
	}

	if !verified {
		// Amount drift: row recorded for admin reconciliation, wallet stays
		// untouched. Return early so the outer tx still commits the
		// processed_stripe_events claim + the verified=false row.
		return nil, nil
	}

	if _, err := tx.Exec(ctx,
		`UPDATE licenses SET credits = credits + $1 WHERE org_id = $2`,
		bundle, orgID,
	); err != nil {
		return nil, fmt.Errorf("add credits to wallet: %w", err)
	}

	h.log.Info("credits added", "org_id", orgID, "bundle", bundle, "amount_cents", amountCents)
	return nil, nil
}

// handleSubscriptionUpgrade upgrades an org to Enterprise tier. Issues a fresh
// `mg_ent_*` key, signs a 30-day Enterprise JWT (the offline credential the CLI
// caches at ~/.metricguard/license.jwt), and atomically writes both to the DB.
// The Clerk PATCH is best-effort post-commit — DB is the source of truth.
//
// G2-Issue-3: pre-S30 the DB UPDATE, JWT mint, and Clerk PATCH ran as
// three independent calls with no transaction; any combination of
// failures left the customer in a split-brain state (DB on enterprise,
// Clerk on credits, or DB unchanged with a signed JWT in the wild).
// The DB UPDATE now happens inside a transaction; the JWT is signed
// inside the transaction and persisted as part of the same UPDATE;
// the Clerk PATCH is best-effort and runs post-commit (already
// idempotent — Clerk metadata writes overwrite).
func (h *BillingHandler) handleSubscriptionUpgrade(ctx context.Context, tx pgx.Tx, orgID string, cs stripe.CheckoutSession) (func(), error) {
	customerID := ""
	if cs.Customer != nil {
		customerID = cs.Customer.ID
	}

	// Per-event-type idempotency belt: the processed_stripe_events
	// guard at Webhook entry is the suspenders, but if a retry slips
	// through we still skip the duplicate write.
	//
	// Gate-B (re-subscribe during grace): an already-enterprise row that is
	// mid-cancellation (payment_status='canceled' or grace_until set) is NOT
	// a duplicate — it is a RENEWAL. Treating it as a no-op would leave the
	// canceled/grace fields in place, and SweepExpiredGrace would later demote
	// a customer whose subscription is active again. Clear the cancellation
	// (keep the existing valid key/JWT — grace never rotated it) instead of
	// re-running the full key rotation.
	var currentTier, paymentStatus string
	var graceUntil *time.Time
	if err := tx.QueryRow(ctx,
		`SELECT tier, payment_status, grace_until
		 FROM licenses
		 WHERE org_id = $1 AND active = true
		 FOR UPDATE`,
		orgID,
	).Scan(&currentTier, &paymentStatus, &graceUntil); err != nil {
		return nil, fmt.Errorf("lock license row on upgrade: %w", err)
	}
	if currentTier == "enterprise" {
		if paymentStatus == "canceled" || graceUntil != nil {
			if _, err := tx.Exec(ctx,
				`UPDATE licenses
				 SET payment_status = 'active', past_due_since = NULL, grace_until = NULL,
				     stripe_customer_id = COALESCE(NULLIF($2, ''), stripe_customer_id)
				 WHERE org_id = $1`,
				orgID, customerID,
			); err != nil {
				return nil, fmt.Errorf("clear cancellation on re-subscribe: %w", err)
			}
			h.log.Info("enterprise org re-subscribed during grace; cleared cancellation", "org_id", orgID)
			return nil, nil
		}
		// Clean active enterprise — a genuine duplicate webhook. Still record a
		// missing stripe_customer_id (the duplicate may be the first event that
		// carries it): without it, the customer portal link cannot be built and
		// later invoice.* events that only key on customer cannot resolve the
		// org. COALESCE/NULLIF leaves an existing id untouched and is a no-op
		// when the webhook carries none.
		if customerID != "" {
			if _, err := tx.Exec(ctx,
				`UPDATE licenses
				 SET stripe_customer_id = COALESCE(NULLIF($2, ''), stripe_customer_id)
				 WHERE org_id = $1 AND active = true AND (stripe_customer_id IS NULL OR stripe_customer_id = '')`,
				orgID, customerID,
			); err != nil {
				return nil, fmt.Errorf("record stripe_customer_id on duplicate checkout: %w", err)
			}
		}
		h.log.Info("org already enterprise, skipping duplicate webhook", "org_id", orgID)
		return nil, nil
	}

	entKey, err := generateLicenseKey("mg_ent_")
	if err != nil {
		return nil, fmt.Errorf("generate enterprise license key: %w", err)
	}

	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		return nil, fmt.Errorf("sign enterprise JWT: %w", err)
	}

	// G4-14 / rank=39: capture the old JTI while holding the license row lock.
	// The tier/key update below happens before the revocation INSERT so all
	// writers acquire locks in licenses -> revocation singleton order. Without
	// revocation, an org that was previously on
	// a credits/legacy tier (or re-upgrading after a downgrade) carries an
	// old JWT whose `jti` /license/validate would still echo as Valid:true
	// until its 30-day exp — a stale token outlives the upgrade. Reading
	// jwt_token_enc on the same tx and INSERT…ON CONFLICT DO NOTHING is
	// idempotent and adds one round-trip per upgrade.
	var oldJTI string
	var oldJWTEnc []byte
	if err := tx.QueryRow(ctx,
		`SELECT jwt_token_enc FROM licenses WHERE org_id = $1`,
		orgID,
	).Scan(&oldJWTEnc); err != nil {
		return nil, fmt.Errorf("read old enterprise jwt on upgrade: %w", err)
	}
	if len(oldJWTEnc) > 0 {
		oldJWT, decErr := decodeJWT(h.cr, oldJWTEnc)
		if decErr != nil {
			return nil, fmt.Errorf("decrypt old enterprise jwt on upgrade: %w", decErr)
		}
		claims, verifyErr := h.signer.VerifyStoredLicenseJWT(oldJWT, orgID)
		if verifyErr != nil {
			return nil, fmt.Errorf("verify old enterprise jwt on upgrade: %w", verifyErr)
		}
		oldJTI = claims.JTI
	}

	// B-1: write key_hash + sealed JWT.
	jwtEnc, err := encodeJWT(h.cr, jwt)
	if err != nil {
		return nil, fmt.Errorf("encrypt enterprise JWT: %w", err)
	}
	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET tier = 'enterprise', stripe_customer_id = $1, key_hash = $3,
		     jwt_token_enc = $4, jwt_expires_at = $5, legacy_key = false,
		     grace_until = NULL,
		     payment_status = 'active', past_due_since = NULL
		 WHERE org_id = $2`,
		customerID, orgID, license.HashKey(entKey), jwtEnc, jwtExp,
	); err != nil {
		return nil, fmt.Errorf("update license tier in DB: %w", err)
	}
	if oldJTI != "" {
		if _, err := tx.Exec(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ($1, $2, 'reupgrade_rotation')
			 ON CONFLICT (jti) DO NOTHING`,
			oldJTI, orgID,
		); err != nil {
			return nil, fmt.Errorf("revoke old jti on upgrade: %w", err)
		}
	}

	// Side effects run post-commit (the DB is the source of truth — the
	// dashboard reads tier from /license/info). Clerk PATCH is best-effort;
	// a failure is logged at ERROR for reconciliation.
	postCommit := func() {
		if h.clerk != nil {
			if err := h.clerk.UpdateOrgOnUpgrade(orgID, "enterprise", customerID, entKey); err != nil {
				h.log.Error("failed to update org metadata in Clerk (DB committed; reconcile via admin)", "error", err, "org_id", orgID)
			}
		}
		h.log.Info("org upgraded to Enterprise", "org_id", orgID, "stripe_customer", customerID)

		notifyCtx, notifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
		go func() {
			defer notifyCancel()
			defer func() {
				if rec := recover(); rec != nil {
					h.log.Error("founder notify panic", "panic", rec, "org_id", orgID)
				}
			}()
			h.founder.NotifyProUpgrade(notifyCtx, orgID)
		}()
	}
	return postCommit, nil
}

// handleSubscriptionCreated mostly logs; the upgrade work happens in
// checkout.session.completed. We use it as a defense-in-depth fallback in case
// Stripe delivers events out of order — if we see a created event for an
// existing customer who is not yet on Enterprise, we promote them.
//
// G2-Issue-11: sub.Metadata["org_id"] is now populated by CreateCheckout
// (params.SubscriptionData.AddMetadata). Older subscriptions (pre-S30)
// fall back to the stripe_customer_id lookup.
func (h *BillingHandler) handleSubscriptionCreated(ctx context.Context, tx pgx.Tx, event stripe.Event) (func(), error) {
	var sub stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &sub); err != nil {
		return nil, fmt.Errorf("parse subscription.created: %w", err)
	}
	customerID := ""
	if sub.Customer != nil {
		customerID = sub.Customer.ID
	}
	orgID := sub.Metadata["org_id"]
	if orgID == "" && customerID != "" {
		// Fall back to looking up the org by stripe_customer_id.
		_ = tx.QueryRow(ctx,
			`SELECT org_id FROM licenses WHERE stripe_customer_id = $1 AND active = true LIMIT 1`,
			customerID,
		).Scan(&orgID)
	}
	if orgID == "" {
		h.log.Warn("subscription.created missing org_id", "customer", customerID)
		return nil, nil
	}

	// Delegate to handleSubscriptionUpgrade, which now distinguishes a clean
	// active enterprise (duplicate no-op) from an enterprise row mid-grace
	// (re-subscribe → clear cancellation) from a non-enterprise org (full
	// upgrade). Doing the enterprise no-op here would skip the grace-clear and
	// re-open the Gate-B re-subscribe-during-grace demotion bug.
	cs := stripe.CheckoutSession{}
	if customerID != "" {
		cs.Customer = &stripe.Customer{ID: customerID}
	}
	return h.handleSubscriptionUpgrade(ctx, tx, orgID, cs)
}

// handleSubscriptionUpdated handles plan changes and status flips.
//
// G2-Issue-15: pre-S30 the handler cleared payment_status='past_due' on
// recovery to active/trialing but did NOT re-run tier promotion — if
// the customer had been demoted to credits during past_due, recovery
// left them stuck on credits. Now we additionally re-promote when the
// recovery transition crosses from non-enterprise back to active.
func (h *BillingHandler) handleSubscriptionUpdated(ctx context.Context, tx pgx.Tx, event stripe.Event) (func(), error) {
	var sub stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &sub); err != nil {
		return nil, fmt.Errorf("parse subscription.updated: %w", err)
	}
	orgID := sub.Metadata["org_id"]
	customerID := ""
	if sub.Customer != nil {
		customerID = sub.Customer.ID
	}
	if orgID == "" && customerID != "" {
		_ = tx.QueryRow(ctx,
			`SELECT org_id FROM licenses WHERE stripe_customer_id = $1 AND active = true LIMIT 1`,
			customerID,
		).Scan(&orgID)
	}
	if orgID == "" {
		h.log.Debug("subscription.updated without org_id, skipping", "id", sub.ID)
		return nil, nil
	}

	switch sub.Status {
	case stripe.SubscriptionStatusActive, stripe.SubscriptionStatusTrialing:
		// G2-Issue-15: if the org was demoted to credits during the
		// past_due window, re-promote to enterprise. Skip re-promotion
		// (but still clear a transient past_due) if the subscription is
		// set to cancel at period end — handleSubscriptionDeleted owns the
		// downgrade lifecycle.
		if sub.CancelAtPeriodEnd {
			if _, err := tx.Exec(ctx,
				`UPDATE licenses
				 SET payment_status = 'active', past_due_since = NULL
				 WHERE org_id = $1 AND payment_status = 'past_due'`,
				orgID,
			); err != nil {
				h.log.Error("failed to clear past_due (cancel-at-period-end)", "error", err, "org_id", orgID)
				return nil, err
			}
			h.log.Info("subscription.updated: cancel_at_period_end set, leaving grace lifecycle to deletion", "org_id", orgID)
			return nil, nil
		}

		// Active and NOT scheduled to cancel. Clear past_due AND any
		// canceled/grace state — this is the re-subscribe / un-cancel
		// during grace path (Gate-B). Without clearing grace_until here even
		// when the row is already enterprise, SweepExpiredGrace would later
		// demote a customer whose subscription is active again.
		if _, err := tx.Exec(ctx,
			`UPDATE licenses
			 SET payment_status = 'active', past_due_since = NULL, grace_until = NULL
			 WHERE org_id = $1
			   AND (payment_status IN ('past_due', 'canceled') OR grace_until IS NOT NULL)`,
			orgID,
		); err != nil {
			h.log.Error("failed to clear past_due/grace on recovery", "error", err, "org_id", orgID)
			return nil, err
		}

		var currentTier string
		_ = tx.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID).Scan(&currentTier)
		if currentTier != "enterprise" {
			h.log.Info("subscription.updated: re-promoting recovered org to enterprise", "org_id", orgID, "prev_tier", currentTier)
			cs := stripe.CheckoutSession{}
			if customerID != "" {
				cs.Customer = &stripe.Customer{ID: customerID}
			}
			return h.handleSubscriptionUpgrade(ctx, tx, orgID, cs)
		}
	case stripe.SubscriptionStatusPastDue, stripe.SubscriptionStatusUnpaid:
		if _, err := tx.Exec(ctx,
			`UPDATE licenses
			 SET payment_status = 'past_due', past_due_since = COALESCE(past_due_since, NOW())
			 WHERE org_id = $1`,
			orgID,
		); err != nil {
			h.log.Error("failed to set past_due", "error", err, "org_id", orgID)
			return nil, err
		}
		h.log.Warn("subscription past_due", "org_id", orgID, "status", sub.Status)
	}
	return nil, nil
}

// handleInvoicePaymentFailed marks the license past_due and pings the
// founder via the dedicated NotifyPaymentFailed channel.
//
// G2-Issue-10: pre-S30 this fired NotifyProUpgrade with a ":warning:
// payment_failed:" string prefix, polluting any "upgrades this week"
// counter that downstream consumers maintain.
func (h *BillingHandler) handleInvoicePaymentFailed(ctx context.Context, tx pgx.Tx, event stripe.Event) (func(), error) {
	var inv stripe.Invoice
	if err := json.Unmarshal(event.Data.Raw, &inv); err != nil {
		return nil, fmt.Errorf("parse invoice.payment_failed: %w", err)
	}
	customerID := ""
	if inv.Customer != nil {
		customerID = inv.Customer.ID
	}

	var orgID string
	if err := tx.QueryRow(ctx,
		`SELECT org_id FROM licenses WHERE stripe_customer_id = $1 AND active = true LIMIT 1`,
		customerID,
	).Scan(&orgID); err != nil {
		h.log.Warn("invoice.payment_failed: no license matched", "customer", customerID)
		return nil, nil
	}

	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET payment_status = 'past_due', past_due_since = COALESCE(past_due_since, NOW())
		 WHERE org_id = $1`,
		orgID,
	); err != nil {
		return nil, fmt.Errorf("mark license past_due: %w", err)
	}
	h.log.Warn("payment failed — license marked past_due", "org_id", orgID, "amount_due", inv.AmountDue)

	var postCommit func()
	if h.founder != nil {
		amountDue := inv.AmountDue
		postCommit = func() {
			notifyCtx, notifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
			go func() {
				defer notifyCancel()
				defer func() {
					if rec := recover(); rec != nil {
						h.log.Error("founder notify panic", "panic", rec, "org_id", orgID)
					}
				}()
				h.founder.NotifyPaymentFailed(notifyCtx, orgID, amountDue)
			}()
		}
	}
	return postCommit, nil
}

// handleInvoicePaymentSucceeded clears past_due once payment recovers.
func (h *BillingHandler) handleInvoicePaymentSucceeded(ctx context.Context, tx pgx.Tx, event stripe.Event) (func(), error) {
	var inv stripe.Invoice
	if err := json.Unmarshal(event.Data.Raw, &inv); err != nil {
		return nil, fmt.Errorf("parse invoice.payment_succeeded: %w", err)
	}
	customerID := ""
	if inv.Customer != nil {
		customerID = inv.Customer.ID
	}
	if customerID == "" {
		return nil, nil
	}
	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET payment_status = 'active', past_due_since = NULL
		 WHERE stripe_customer_id = $1 AND payment_status = 'past_due'`,
		customerID,
	); err != nil {
		return nil, fmt.Errorf("clear past_due on payment success: %w", err)
	}
	return nil, nil
}

// handleSubscriptionDeleted handles Enterprise cancellation.
//
// G2-Issue-8: pre-S30 this rotated the key + JWT immediately on every
// subscription.deleted event, breaking every customer CI pipeline at
// midnight when they cancel at end-of-month. Now we honour
// CancelAtPeriodEnd + CurrentPeriodEnd to record a grace window on
// licenses.grace_until; the daily grace sweeper (SweepExpiredGrace, wired
// in main.go) demotes once the grace window elapses, and /license/refresh
// stops minting Enterprise JWTs past grace. Immediate terminations
// (refund, fraud, etc.) still downgrade in place.
func (h *BillingHandler) handleSubscriptionDeleted(ctx context.Context, tx pgx.Tx, event stripe.Event) (func(), error) {
	var sub stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &sub); err != nil {
		return nil, fmt.Errorf("parse subscription.deleted: %w", err)
	}

	orgID := sub.Metadata["org_id"]
	customerID := ""
	if sub.Customer != nil {
		customerID = sub.Customer.ID
	}
	if orgID == "" && customerID != "" {
		_ = tx.QueryRow(ctx,
			`SELECT org_id FROM licenses WHERE stripe_customer_id = $1 AND active = true LIMIT 1`,
			customerID,
		).Scan(&orgID)
	}
	if orgID == "" {
		h.log.Error("subscription.deleted missing org_id metadata", "sub_id", sub.ID)
		return nil, nil
	}

	// G2-Issue-8: grace window decision.
	//
	// Stripe's subscription.deleted fires when the subscription record
	// is purged. For cancel-at-period-end, that purge happens AT period
	// end (so CurrentPeriodEnd is in the past by definition). For
	// immediate cancellation (refund, admin action, fraud), it fires
	// right away with a future CurrentPeriodEnd preserved if any.
	//
	// We treat a future CurrentPeriodEnd as the grace boundary: keep
	// the customer on enterprise until then, then downgrade. Past or
	// zero CurrentPeriodEnd → immediate downgrade.
	graceUntil := time.Time{}
	if sub.Items != nil && len(sub.Items.Data) > 0 && sub.Items.Data[0] != nil {
		// stripe-go/v82 moved CurrentPeriodEnd onto SubscriptionItem.
		// Use the first item's CurrentPeriodEnd as the grace anchor
		// (all items on a sub typically share the same period).
		if pe := sub.Items.Data[0].CurrentPeriodEnd; pe > time.Now().Unix() {
			graceUntil = time.Unix(pe, 0).UTC()
		}
	}

	var currentTier string
	if err := tx.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID).Scan(&currentTier); err == nil && currentTier == "credits" {
		// Already downgraded by an earlier delivery — idempotent.
		h.log.Info("org already on credits tier, skipping duplicate webhook", "org_id", orgID)
		return nil, nil
	}

	if !graceUntil.IsZero() {
		// Record the grace window; do NOT rotate the key yet. The CLI
		// continues to validate against the existing JWT until grace_until
		// passes and the sweeper demotes the row (and /license/refresh
		// stops handing out Enterprise tokens once grace lapses). The
		// payment_status='canceled' write commits atomically with the
		// processed_stripe_events claim — closing the give-it-away path
		// where a failed UPDATE used to leave the org Enterprise forever.
		if _, err := tx.Exec(ctx,
			`UPDATE licenses
			 SET grace_until = $2,
			     payment_status = 'canceled'
			 WHERE org_id = $1`,
			orgID, graceUntil,
		); err != nil {
			return nil, fmt.Errorf("write grace_until: %w", err)
		}
		h.log.Info("enterprise org cancelled; grace recorded", "org_id", orgID, "grace_until", graceUntil)

		var postCommit func()
		if h.founder != nil {
			gu := graceUntil
			postCommit = func() {
				notifyCtx, notifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
				go func() {
					defer notifyCancel()
					defer func() {
						if rec := recover(); rec != nil {
							h.log.Error("founder notify panic", "panic", rec, "org_id", orgID)
						}
					}()
					h.founder.NotifyCancel(notifyCtx, orgID, gu)
				}()
			}
		}
		return postCommit, nil
	}

	// No grace window — immediate downgrade.
	return h.downgradeToCredits(ctx, tx, orgID)
}

// downgradeToCredits rotates the license key + JWT to a credits-tier
// state with zero balance, on the supplied transaction. Separated from
// handleSubscriptionDeleted so the grace sweeper (SweepExpiredGrace) can
// call it directly. Returns a post-commit callback (Clerk PATCH + founder
// notify) the caller runs only after committing the tx.
func (h *BillingHandler) downgradeToCredits(ctx context.Context, tx pgx.Tx, orgID string) (func(), error) {
	creditsKey, err := generateLicenseKey(license.PrefixForTier(license.TierCredits))
	if err != nil {
		return nil, fmt.Errorf("generate credits license key: %w", err)
	}
	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, license.TierCredits, 30*24*time.Hour)
	if err != nil {
		return nil, fmt.Errorf("sign credits JWT on downgrade: %w", err)
	}

	// G4-14 (rank=41 corrected): lock and read the license before touching the
	// revocation singleton. Rotating key_hash a few lines below is
	// the binding revocation for the paid surface (LicenseAuth on
	// /sarif/upload, /credits/*, /findings/* looks up by SHA256(key) →
	// the old key cannot reach those routes once key_hash flips).
	// The revoked_jwts INSERT here additionally closes the
	// validate-echo path: without the JTI on the revoked list, a stolen
	// JWT could still be probed against /license/validate (which echoes
	// Valid:true on a signature-valid, non-revoked, non-expired JWT
	// regardless of the underlying license row's key_hash). Belt + suspenders;
	// the key_hash rotation is the load-bearing half.
	var oldJTI string
	var oldJWTEnc []byte
	if err := tx.QueryRow(ctx,
		`SELECT jwt_token_enc FROM licenses WHERE org_id = $1 FOR UPDATE`,
		orgID,
	).Scan(&oldJWTEnc); err != nil {
		return nil, fmt.Errorf("lock license row on downgrade: %w", err)
	}
	oldJWT, decErr := decodeJWT(h.cr, oldJWTEnc)
	if decErr != nil {
		return nil, fmt.Errorf("decrypt old subscription jwt: %w", decErr)
	}
	claims, verifyErr := h.signer.VerifyStoredLicenseJWT(oldJWT, orgID)
	if verifyErr != nil {
		return nil, fmt.Errorf("verify old subscription jwt: %w", verifyErr)
	}
	oldJTI = claims.JTI

	// B-1: write key_hash + sealed JWT.
	jwtEnc, err := encodeJWT(h.cr, jwt)
	if err != nil {
		return nil, fmt.Errorf("encrypt credits JWT on downgrade: %w", err)
	}
	// Audit batch rank=1 — preserve existing credits balance on Enterprise
	// downgrade. The prior SET included `credits = 0`, which silently destroyed
	// coupon-granted and bundle-purchased balances every time a subscription
	// cancelled (a refund-dispute trigger). The wallet now survives the tier
	// transition; an empty wallet stays at credits = 0, a populated wallet keeps
	// its coupons + bundles + grandfathered balance.
	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET tier = 'credits', key_hash = $2,
		     jwt_token_enc = $3, jwt_expires_at = $4, legacy_key = false,
		     grace_until = NULL
		 WHERE org_id = $1`,
		orgID, license.HashKey(creditsKey), jwtEnc, jwtExp,
	); err != nil {
		return nil, fmt.Errorf("downgrade license tier in DB: %w", err)
	}
	if oldJTI != "" {
		if _, err := tx.Exec(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ($1, $2, 'subscription_canceled')
			 ON CONFLICT (jti) DO NOTHING`,
			oldJTI, orgID,
		); err != nil {
			return nil, fmt.Errorf("revoke old jti on downgrade: %w", err)
		}
	}

	postCommit := func() {
		if h.clerk != nil {
			if err := h.clerk.UpdateOrgOnUpgrade(orgID, "credits", "", creditsKey); err != nil {
				h.log.Error("failed to update org metadata in Clerk on downgrade (DB committed)", "error", err, "org_id", orgID)
			}
		}
		h.log.Info("org downgraded to credits tier (wallet preserved)", "org_id", orgID)

		if h.founder != nil {
			notifyCtx, notifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
			go func() {
				defer notifyCancel()
				defer func() {
					if rec := recover(); rec != nil {
						h.log.Error("founder notify panic", "panic", rec, "org_id", orgID)
					}
				}()
				h.founder.NotifyCancel(notifyCtx, orgID, time.Time{})
			}()
		}
	}
	return postCommit, nil
}

// SweepExpiredGrace demotes every Enterprise org whose grace window has
// elapsed. handleSubscriptionDeleted records grace_until + payment_status=
// 'canceled' on a cancel-at-period-end but does NOT rotate the key (the CLI
// keeps validating against its cached JWT until grace lapses). This sweep is
// the half that actually reads grace_until and demotes once it passes —
// closing the give-it-away where grace_until was written but never acted on.
// /license/refresh independently stops minting Enterprise JWTs past grace, so
// a cancelled org cannot refresh its way back to Enterprise between sweeps.
//
// Each org is demoted in its own transaction (re-checked FOR UPDATE so a
// concurrent re-subscribe cannot be clobbered) and one failure does not block
// the rest. Run on the daily background sweep.
func (h *BillingHandler) SweepExpiredGrace(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx,
		`SELECT org_id FROM licenses
		 WHERE tier = 'enterprise' AND active = true
		   AND grace_until IS NOT NULL AND grace_until < NOW()`,
	)
	if err != nil {
		h.log.Error("grace sweep: query expired-grace orgs failed", "error", err)
		return
	}
	var orgs []string
	for rows.Next() {
		var org string
		if err := rows.Scan(&org); err == nil {
			orgs = append(orgs, org)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		h.log.Error("grace sweep: row iteration failed", "error", err)
		return
	}

	demoted := 0
	for _, org := range orgs {
		tx, err := h.db.Begin(ctx)
		if err != nil {
			h.log.Error("grace sweep: begin tx failed", "error", err, "org_id", org)
			continue
		}
		// Re-check inside the tx with FOR UPDATE so a concurrent upgrade or
		// webhook delivery that re-subscribed the org between the SELECT and
		// now is not clobbered.
		var graceLapsed bool
		if err := tx.QueryRow(ctx,
			`SELECT (grace_until IS NOT NULL AND grace_until < NOW())
			 FROM licenses
			 WHERE org_id = $1 AND tier = 'enterprise' AND active = true
			 FOR UPDATE`,
			org,
		).Scan(&graceLapsed); err != nil {
			// Row vanished or no longer enterprise — skip.
			_ = tx.Rollback(ctx)
			continue
		}
		if !graceLapsed {
			_ = tx.Rollback(ctx)
			continue
		}
		postCommit, err := h.downgradeToCredits(ctx, tx, org)
		if err != nil {
			_ = tx.Rollback(ctx)
			h.log.Error("grace sweep: downgrade failed", "error", err, "org_id", org)
			continue
		}
		if err := tx.Commit(ctx); err != nil {
			h.log.Error("grace sweep: commit failed", "error", err, "org_id", org)
			continue
		}
		if postCommit != nil {
			postCommit()
		}
		demoted++
	}
	if demoted > 0 {
		h.log.Info("grace sweep: demoted expired-grace orgs", "count", demoted)
	}
}
