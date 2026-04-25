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
)

// BillingHandler manages Stripe checkout, portal, and webhook events.
type BillingHandler struct {
	cfg     *config.Config
	db      *pgxpool.Pool
	log     *slog.Logger
	clerk   *integration.ClerkClient
	founder *integration.FounderAlerts
}

// NewBillingHandler creates a new BillingHandler.
func NewBillingHandler(cfg *config.Config, db *pgxpool.Pool, log *slog.Logger, clerk *integration.ClerkClient, founder *integration.FounderAlerts) *BillingHandler {
	stripe.Key = cfg.StripeSecretKey
	return &BillingHandler{cfg: cfg, db: db, log: log, clerk: clerk, founder: founder}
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

// CreatePortal creates a Stripe Customer Portal session.
// POST /api/v1/billing/portal
func (h *BillingHandler) CreatePortal(w http.ResponseWriter, r *http.Request) {
	var req struct {
		CustomerID string `json:"customer_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.CustomerID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "customer_id required"})
		return
	}

	params := &stripe.BillingPortalSessionParams{
		Customer:  stripe.String(req.CustomerID),
		ReturnURL: stripe.String(fmt.Sprintf("%s/settings", h.cfg.FrontendURL)),
	}

	s, err := portalsession.New(params)
	if err != nil {
		h.log.Error("stripe portal creation failed", "error", err)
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
	case "customer.subscription.deleted":
		h.handleSubscriptionDeleted(event)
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

// handleSubscriptionUpgrade is the original handleCheckoutCompleted logic, renamed.
func (h *BillingHandler) handleSubscriptionUpgrade(orgID string, cs stripe.CheckoutSession) {
	customerID := ""
	if cs.Customer != nil {
		customerID = cs.Customer.ID
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// Idempotency: skip if org is already PRO (Stripe may retry webhooks)
	var currentTier string
	if err := h.db.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID).Scan(&currentTier); err == nil && currentTier == "pro" {
		h.log.Info("org already pro, skipping duplicate webhook", "org_id", orgID)
		return
	}

	// Generate a new PRO-prefixed license key
	proKey, err := generateLicenseKey("mg_pro_")
	if err != nil {
		h.log.Error("failed to generate PRO license key", "error", err, "org_id", orgID)
		return
	}

	_, err = h.db.Exec(ctx,
		`UPDATE licenses
		 SET tier = 'pro', scan_limit = 0, stripe_customer_id = $1, key = $3
		 WHERE org_id = $2`,
		customerID, orgID, proKey,
	)
	if err != nil {
		h.log.Error("failed to update license tier in DB", "error", err, "org_id", orgID)
		// Continue to update Clerk even if DB fails — next webhook retry will fix DB
	}

	// Single atomic PATCH to Clerk — avoids sequential PATCHes overwriting each other
	if err := h.clerk.UpdateOrgOnUpgrade(orgID, "pro", customerID, proKey); err != nil {
		h.log.Error("failed to update org metadata in Clerk", "error", err, "org_id", orgID)
	}

	h.log.Info("org upgraded to PRO", "org_id", orgID, "stripe_customer", customerID)

	go h.founder.NotifyProUpgrade(orgID)
}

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

	// Idempotency: skip if org is already free (Stripe may retry webhooks)
	var currentTier string
	if err := h.db.QueryRow(ctx, `SELECT tier FROM licenses WHERE org_id = $1 AND active = true`, orgID).Scan(&currentTier); err == nil && currentTier == "free" {
		h.log.Info("org already free, skipping duplicate webhook", "org_id", orgID)
		return
	}

	// Generate a new free-prefixed license key
	freeKey, err := generateLicenseKey("mg_free_")
	if err != nil {
		h.log.Error("failed to generate free license key", "error", err, "org_id", orgID)
		return
	}

	_, err = h.db.Exec(ctx,
		`UPDATE licenses
		 SET tier = 'free', scan_limit = 10, key = $2
		 WHERE org_id = $1`,
		orgID, freeKey,
	)
	if err != nil {
		h.log.Error("failed to downgrade license tier in DB", "error", err, "org_id", orgID)
	}

	// Single atomic PATCH to Clerk
	if err := h.clerk.UpdateOrgOnUpgrade(orgID, "free", "", freeKey); err != nil {
		h.log.Error("failed to update org metadata in Clerk", "error", err, "org_id", orgID)
	}

	h.log.Info("org downgraded to free", "org_id", orgID)
}
