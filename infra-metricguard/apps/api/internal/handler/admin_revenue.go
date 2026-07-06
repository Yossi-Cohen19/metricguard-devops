package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"time"
)

// stripeAPIBase is the Stripe REST base URL. A package-level var (not a const)
// so tests can point the read-only Stripe fetchers at an httptest server and
// exercise the HTTP status-code boundary without a live call.
var stripeAPIBase = "https://api.stripe.com"

// stripeOK reports whether a Stripe response is a 2xx. A non-2xx (401 bad key,
// 429 rate limit, 5xx outage) returns an `{"error":...}` body that decodes
// cleanly into an empty data slice — so without this check a Stripe failure
// would masquerade as "$0, real data" instead of falling back to the estimate.
func stripeOK(resp *http.Response) bool {
	return resp.StatusCode/100 == 2
}

// P5-ADMIN-003 (Batch B-1): real MRR/ARR from active Stripe subscriptions.
//
// The prior dashboard reported MRR as `enterprise_count × list price` — a DB
// row-count times a constant, not actual billed revenue. This file fetches
// the active subscriptions Stripe already exposes (the same REST list the
// StripeDrift card calls) and sums their real, monthly-normalized amounts.
// The HTTP fetch is a thin wrapper around the read-only list endpoint; the
// normalization/summation lives in the pure sumMonthlyMRRUSD below so it is
// unit-tested without a network call. Mirrors stripeActiveSubscriptionCount:
// raw net/http (no stripe-go coupling), Bearer STRIPE_SECRET_KEY, paginated,
// 8s timeout, graceful (-1/false) on any failure so the caller can fall back
// to the count×list-price estimate.

type stripeRecurring struct {
	Interval      string `json:"interval"`       // "month" | "year" | "week" | "day"
	IntervalCount int    `json:"interval_count"` // bills every N intervals; default 1
}

type stripePrice struct {
	UnitAmount int64           `json:"unit_amount"` // cents
	Recurring  stripeRecurring `json:"recurring"`
}

type stripeSubItem struct {
	Quantity int64       `json:"quantity"`
	Price    stripePrice `json:"price"`
}

type stripeSubscription struct {
	ID                string `json:"id"`
	Status            string `json:"status"`              // active, past_due, canceled, trialing, ...
	CurrentPeriodEnd  int64  `json:"current_period_end"`  // unix seconds; 0 if unknown
	CancelAtPeriodEnd bool   `json:"cancel_at_period_end"`
	Items             struct {
		Data []stripeSubItem `json:"data"`
	} `json:"items"`
}

// orgSubscription is the safe, founder-facing projection of one Stripe
// subscription shown on the per-org admin detail page. No secrets — just
// status, the monthly amount, the renewal date, and the cancel flag.
type orgSubscription struct {
	ID                string  `json:"id"`
	Status            string  `json:"status"`
	MonthlyAmountUSD  float64 `json:"monthly_amount_usd"`
	CurrentPeriodEnd  int64   `json:"current_period_end"`
	CancelAtPeriodEnd bool    `json:"cancel_at_period_end"`
}

// orgSubscriptionFromStripe projects a raw Stripe subscription into the
// founder-facing summary, reusing the monthly normalization used for MRR.
func orgSubscriptionFromStripe(s stripeSubscription) orgSubscription {
	return orgSubscription{
		ID:                s.ID,
		Status:            s.Status,
		MonthlyAmountUSD:  sumMonthlyMRRUSD([]stripeSubscription{s}),
		CurrentPeriodEnd:  s.CurrentPeriodEnd,
		CancelAtPeriodEnd: s.CancelAtPeriodEnd,
	}
}

// stripeSubscriptionForCustomer fetches the most-recent subscription for a
// Stripe customer and returns its founder-facing summary, or (nil, false) when
// Stripe is unconfigured/unreachable or the customer id is empty (credits/legacy
// orgs with no subscription). Read-only; graceful on every failure.
func stripeSubscriptionForCustomer(ctx context.Context, log *slog.Logger, customerID string) (*orgSubscription, bool) {
	key := os.Getenv("STRIPE_SECRET_KEY")
	if key == "" || customerID == "" {
		return nil, false
	}

	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	q := url.Values{}
	q.Set("status", "all")
	q.Set("limit", "1")
	q.Set("customer", customerID)
	req, err := http.NewRequestWithContext(cctx, http.MethodGet,
		stripeAPIBase+"/v1/subscriptions?"+q.Encode(), nil)
	if err != nil {
		return nil, false
	}
	req.Header.Set("Authorization", "Bearer "+key)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Debug("stripe org subscription: request failed", "error", err)
		return nil, false
	}
	defer resp.Body.Close()
	if !stripeOK(resp) {
		log.Debug("stripe org subscription: non-2xx", "status", resp.StatusCode)
		return nil, false
	}

	var body struct {
		Data []stripeSubscription `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, false
	}
	if len(body.Data) == 0 {
		// Customer exists but has no subscription on file.
		return nil, true
	}
	out := orgSubscriptionFromStripe(body.Data[0])
	return &out, true
}

// monthlyMRRCents normalizes one subscription item's recurring charge to a
// monthly amount in cents. interval_count/quantity of 0 are treated as 1; an
// unknown / one-time interval contributes no MRR.
func monthlyMRRCents(it stripeSubItem) float64 {
	qty := it.Quantity
	if qty <= 0 {
		qty = 1
	}
	ic := it.Price.Recurring.IntervalCount
	if ic <= 0 {
		ic = 1
	}
	amt := float64(it.Price.UnitAmount) * float64(qty)
	switch it.Price.Recurring.Interval {
	case "month":
		return amt / float64(ic)
	case "year":
		return amt / (12 * float64(ic))
	case "week":
		return amt * 52 / (12 * float64(ic))
	case "day":
		return amt * 365 / (12 * float64(ic))
	default:
		// One-time prices / metered usage / unknown intervals are not
		// recurring monthly revenue.
		return 0
	}
}

// sumMonthlyMRRUSD sums monthly-normalized MRR across the given subscriptions,
// returned in USD.
func sumMonthlyMRRUSD(subs []stripeSubscription) float64 {
	var cents float64
	for _, s := range subs {
		for _, it := range s.Items.Data {
			cents += monthlyMRRCents(it)
		}
	}
	return cents / 100.0
}

// stripeActiveMRR returns the real monthly recurring revenue (USD) summed
// across all active Stripe subscriptions, or (-1, false) when Stripe is
// unconfigured/unreachable so the caller can fall back to the estimate.
func stripeActiveMRR(ctx context.Context, log *slog.Logger) (float64, bool) {
	key := os.Getenv("STRIPE_SECRET_KEY")
	if key == "" {
		return -1, false
	}

	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	var all []stripeSubscription
	startingAfter := ""
	for page := 0; page < 10; page++ {
		q := url.Values{}
		q.Set("limit", "100")
		q.Set("status", "active")
		if startingAfter != "" {
			q.Set("starting_after", startingAfter)
		}
		req, err := http.NewRequestWithContext(cctx, http.MethodGet,
			stripeAPIBase+"/v1/subscriptions?"+q.Encode(), nil)
		if err != nil {
			return -1, false
		}
		req.Header.Set("Authorization", "Bearer "+key)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			log.Debug("stripe mrr: request failed", "error", err)
			return -1, false
		}
		if !stripeOK(resp) {
			resp.Body.Close()
			log.Debug("stripe mrr: non-2xx", "status", resp.StatusCode)
			return -1, false
		}
		var body struct {
			HasMore bool                 `json:"has_more"`
			Data    []stripeSubscription `json:"data"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
			resp.Body.Close()
			return -1, false
		}
		resp.Body.Close()
		all = append(all, body.Data...)
		if !body.HasMore || len(body.Data) == 0 {
			break
		}
		startingAfter = body.Data[len(body.Data)-1].ID
	}
	return sumMonthlyMRRUSD(all), true
}
