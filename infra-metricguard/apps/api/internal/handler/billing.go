package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stripe/stripe-go/v82"
	portalsession "github.com/stripe/stripe-go/v82/billingportal/session"
	checkoutsession "github.com/stripe/stripe-go/v82/checkout/session"
	stripewebhook "github.com/stripe/stripe-go/v82/webhook"

	"github.com/metricguard/api/internal/config"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
)

// BillingHandler manages Stripe checkout, portal, and webhook events.
type BillingHandler struct {
	cfg     *config.Config
	db      *pgxpool.Pool
	log     *slog.Logger
	clerk   *integration.ClerkClient
	founder *integration.FounderAlerts
	signer  *license.Signer
}

// NewBillingHandler creates a new BillingHandler.
func NewBillingHandler(cfg *config.Config, db *pgxpool.Pool, log *slog.Logger, clerk *integration.ClerkClient, founder *integration.FounderAlerts, signer *license.Signer) *BillingHandler {
	stripe.Key = cfg.StripeSecretKey
	return &BillingHandler{cfg: cfg, db: db, log: log, clerk: clerk, founder: founder, signer: signer}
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
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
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
func (h *BillingHandler) Webhook(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read body"})
		return
	}

	event, err := stripewebhook.ConstructEventWithOptions(body, r.Header.Get("Stripe-Signature"), h.cfg.StripeWebhookSecret, stripewebhook.ConstructEventOptions{
		IgnoreAPIVersionMismatch: true,
	})
	if err != nil {
		h.log.Warn("stripe webhook signature verification failed", "error", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid signature"})
		return
	}

	switch event.Type {
	case "checkout.session.completed":
		h.handleCheckoutCompleted(event)
	case "customer.subscription.created":
		h.handleSubscriptionCreated(event)
	case "customer.subscription.updated":
		h.handleSubscriptionUpdated(event)
	case "customer.subscription.deleted":
		h.handleSubscriptionDeleted(event)
	case "invoice.payment_failed":
		h.handleInvoicePaymentFailed(event)
	case "invoice.payment_succeeded":
		h.handleInvoicePaymentSucceeded(event)
	default:
		h.log.Debug("unhandled stripe event", "type", event.Type)
	}

	writeJSON(w, http.StatusOK, map[string]string{"received": "true"})
}

func (h *BillingHandler) handleCheckoutCompleted(event stripe.Event) {
	var cs stripe.CheckoutSession
	if err := json.Unmarshal(event.Data.Raw, &cs); err != nil {
		h.log.Error("failed to parse checkout session", "error", err)
		return
	}

	orgID := cs.Metadata["org_id"]
	if orgID == "" {
		h.log.Error("checkout session missing org_id metadata")
		return
	}

	// Route by purchase type
	if cs.Metadata["purchase_type"] == "credits" {
		h.handleCreditPurchase(orgID, cs)
		return
	}

	// Existing subscription upgrade flow
	h.handleSubscriptionUpgrade(orgID, cs)
}

func (h *BillingHandler) handleCreditPurchase(orgID string, cs stripe.CheckoutSession) {
	bundleStr := cs.Metadata["bundle"]
	var bundle int
	if _, err := fmt.Sscanf(bundleStr, "%d", &bundle); err != nil || bundle <= 0 {
		h.log.Error("invalid bundle in credit purchase metadata", "bundle", bundleStr, "org_id", orgID)
		return
	}

	// Idempotency: skip if this checkout session was already processed
	var existingID string
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	err := h.db.QueryRow(ctx,
		`SELECT id FROM credit_purchases WHERE stripe_checkout_session = $1`,
		cs.ID,
	).Scan(&existingID)
	if err == nil {
		h.log.Info("credit purchase already processed, skipping", "session", cs.ID)
		return
	}

	// Add credits to wallet and log the purchase in a transaction
	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("failed to begin tx for credit purchase", "error", err)
		return
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx,
		`UPDATE licenses SET credits = credits + $1 WHERE org_id = $2`,
		bundle, orgID,
	)
	if err != nil {
		h.log.Error("failed to add credits to wallet", "error", err, "org_id", orgID)
		return
	}

	amountCents := int(cs.AmountTotal)
	_, err = tx.Exec(ctx,
		`INSERT INTO credit_purchases (org_id, credits, amount_cents, stripe_checkout_session)
		 VALUES ($1, $2, $3, $4)`,
		orgID, bundle, amountCents, cs.ID,
	)
	if err != nil {
		h.log.Error("failed to log credit purchase", "error", err)
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("failed to commit credit purchase", "error", err)
		return
	}

	h.log.Info("credits added", "org_id", orgID, "bundle", bundle, "amount_cents", amountCents)
}

// handleSubscriptionUpgrade upgrades an org to Enterprise tier. Issues a fresh
// `mg_ent_*` key, signs a 30-day Enterprise JWT (the offline credential the CLI
// caches at ~/.metricguard/license.jwt), and atomically writes both to the DB
// and Clerk org metadata.
func (h *BillingHandler) handleSubscriptionUpgrade(orgID string, cs stripe.CheckoutSession) {
	customerID := ""
	if cs.Customer != nil {
		customerID = cs.Customer.ID
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var currentTier string
	if err := h.db.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID).Scan(&currentTier); err == nil && currentTier == "enterprise" {
		h.log.Info("org already enterprise, skipping duplicate webhook", "org_id", orgID)
		return
	}

	entKey, err := generateLicenseKey("mg_ent_")
	if err != nil {
		h.log.Error("failed to generate Enterprise license key", "error", err, "org_id", orgID)
		return
	}

	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		h.log.Error("failed to sign Enterprise JWT", "error", err, "org_id", orgID)
		return
	}

	_, err = h.db.Exec(ctx,
		`UPDATE licenses
		 SET tier = 'enterprise', scan_limit = 0, stripe_customer_id = $1, key = $3,
		     jwt_token = $4, jwt_expires_at = $5, legacy_key = false
		 WHERE org_id = $2`,
		customerID, orgID, entKey, jwt, jwtExp,
	)
	if err != nil {
		h.log.Error("failed to update license tier in DB", "error", err, "org_id", orgID)
	}

	if err := h.clerk.UpdateOrgOnUpgrade(orgID, "enterprise", customerID, entKey); err != nil {
		h.log.Error("failed to update org metadata in Clerk", "error", err, "org_id", orgID)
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

// handleSubscriptionCreated mostly logs; the upgrade work happens in
// checkout.session.completed. We use it as a defense-in-depth fallback in case
// Stripe delivers events out of order — if we see a created event for an
// existing customer who is not yet on Enterprise, we promote them.
func (h *BillingHandler) handleSubscriptionCreated(event stripe.Event) {
	var sub stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &sub); err != nil {
		h.log.Error("failed to parse subscription.created", "error", err)
		return
	}
	customerID := ""
	if sub.Customer != nil {
		customerID = sub.Customer.ID
	}
	orgID := sub.Metadata["org_id"]
	if orgID == "" && customerID != "" {
		// Fall back to looking up the org by stripe_customer_id.
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = h.db.QueryRow(ctx,
			`SELECT org_id FROM licenses WHERE stripe_customer_id = $1 AND active = true LIMIT 1`,
			customerID,
		).Scan(&orgID)
	}
	if orgID == "" {
		h.log.Warn("subscription.created missing org_id", "customer", customerID)
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var currentTier string
	_ = h.db.QueryRow(ctx,
		`SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID,
	).Scan(&currentTier)
	if currentTier == "enterprise" {
		h.log.Info("subscription.created: org already enterprise, no-op", "org_id", orgID)
		return
	}

	// Promote — synthesise a CheckoutSession-like value to reuse existing logic.
	cs := stripe.CheckoutSession{}
	if customerID != "" {
		cs.Customer = &stripe.Customer{ID: customerID}
	}
	h.handleSubscriptionUpgrade(orgID, cs)
}

// handleSubscriptionUpdated handles plan changes and status flips. Today we
// only treat status='active' / 'trialing' as keep-on-enterprise, and any
// terminal status as a downgrade trigger (the actual downgrade happens via
// subscription.deleted, but we use this to clear past_due once payment
// recovers).
func (h *BillingHandler) handleSubscriptionUpdated(event stripe.Event) {
	var sub stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &sub); err != nil {
		h.log.Error("failed to parse subscription.updated", "error", err)
		return
	}
	orgID := sub.Metadata["org_id"]
	if orgID == "" {
		h.log.Debug("subscription.updated without org_id, skipping", "id", sub.ID)
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	switch sub.Status {
	case stripe.SubscriptionStatusActive, stripe.SubscriptionStatusTrialing:
		// Recovered from past_due — clear the flag.
		_, _ = h.db.Exec(ctx,
			`UPDATE licenses
			 SET payment_status = 'active', past_due_since = NULL
			 WHERE org_id = $1 AND payment_status = 'past_due'`,
			orgID,
		)
	case stripe.SubscriptionStatusPastDue, stripe.SubscriptionStatusUnpaid:
		_, _ = h.db.Exec(ctx,
			`UPDATE licenses
			 SET payment_status = 'past_due', past_due_since = COALESCE(past_due_since, NOW())
			 WHERE org_id = $1`,
			orgID,
		)
		h.log.Warn("subscription past_due", "org_id", orgID, "status", sub.Status)
	}
}

// handleInvoicePaymentFailed marks the license past_due and pings the founder
// Slack so we can reach out to the customer before grace expires.
func (h *BillingHandler) handleInvoicePaymentFailed(event stripe.Event) {
	var inv stripe.Invoice
	if err := json.Unmarshal(event.Data.Raw, &inv); err != nil {
		h.log.Error("failed to parse invoice.payment_failed", "error", err)
		return
	}
	customerID := ""
	if inv.Customer != nil {
		customerID = inv.Customer.ID
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var orgID string
	if err := h.db.QueryRow(ctx,
		`SELECT org_id FROM licenses WHERE stripe_customer_id = $1 AND active = true LIMIT 1`,
		customerID,
	).Scan(&orgID); err != nil {
		h.log.Warn("invoice.payment_failed: no license matched", "customer", customerID)
		return
	}

	_, _ = h.db.Exec(ctx,
		`UPDATE licenses
		 SET payment_status = 'past_due', past_due_since = COALESCE(past_due_since, NOW())
		 WHERE org_id = $1`,
		orgID,
	)
	h.log.Warn("payment failed — license marked past_due", "org_id", orgID, "amount_due", inv.AmountDue)

	if h.founder != nil {
		notifyCtx, notifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
		go func() {
			defer notifyCancel()
			defer func() {
				if rec := recover(); rec != nil {
					h.log.Error("founder notify panic", "panic", rec, "org_id", orgID)
				}
			}()
			h.founder.NotifyProUpgrade(notifyCtx, "⚠️ payment_failed: "+orgID)
		}()
	}
}

// handleInvoicePaymentSucceeded clears past_due once payment recovers.
func (h *BillingHandler) handleInvoicePaymentSucceeded(event stripe.Event) {
	var inv stripe.Invoice
	if err := json.Unmarshal(event.Data.Raw, &inv); err != nil {
		return
	}
	customerID := ""
	if inv.Customer != nil {
		customerID = inv.Customer.ID
	}
	if customerID == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _ = h.db.Exec(ctx,
		`UPDATE licenses
		 SET payment_status = 'active', past_due_since = NULL
		 WHERE stripe_customer_id = $1 AND payment_status = 'past_due'`,
		customerID,
	)
}

// handleSubscriptionDeleted reverts an Enterprise org back to the credits tier
// with credits=0. The org keeps its login + dashboard but the CLI will refuse
// scans until they buy credits or resubscribe.
func (h *BillingHandler) handleSubscriptionDeleted(event stripe.Event) {
	var sub stripe.Subscription
	if err := json.Unmarshal(event.Data.Raw, &sub); err != nil {
		h.log.Error("failed to parse subscription", "error", err)
		return
	}

	orgID := sub.Metadata["org_id"]
	if orgID == "" {
		h.log.Error("subscription missing org_id metadata")
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	var currentTier string
	if err := h.db.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID).Scan(&currentTier); err == nil && currentTier == "credits" {
		h.log.Info("org already on credits tier, skipping duplicate webhook", "org_id", orgID)
		return
	}

	basicKey, err := generateLicenseKey("mg_basic_")
	if err != nil {
		h.log.Error("failed to generate basic license key", "error", err, "org_id", orgID)
		return
	}
	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, license.TierCredits, 30*24*time.Hour)
	if err != nil {
		h.log.Error("failed to sign credits JWT on downgrade", "error", err, "org_id", orgID)
		return
	}

	_, err = h.db.Exec(ctx,
		`UPDATE licenses
		 SET tier = 'credits', scan_limit = 0, credits = 0, key = $2,
		     jwt_token = $3, jwt_expires_at = $4, legacy_key = false
		 WHERE org_id = $1`,
		orgID, basicKey, jwt, jwtExp,
	)
	if err != nil {
		h.log.Error("failed to downgrade license tier in DB", "error", err, "org_id", orgID)
	}

	if err := h.clerk.UpdateOrgOnUpgrade(orgID, "credits", "", basicKey); err != nil {
		h.log.Error("failed to update org metadata in Clerk", "error", err, "org_id", orgID)
	}

	h.log.Info("org downgraded to credits tier (credits=0)", "org_id", orgID)
}
