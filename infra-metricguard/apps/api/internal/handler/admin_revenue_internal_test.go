package handler

import (
	"context"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func silentRevenueLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
}

// stripeStubServer returns an httptest server that replies with the given
// status + body and records the last request URL (so a test can assert the
// query was built correctly). It points stripeAPIBase at itself and restores
// it + STRIPE_SECRET_KEY via t.Cleanup.
func stripeStubServer(t *testing.T, status int, body string, lastURL *string) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if lastURL != nil {
			*lastURL = r.URL.String()
		}
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	old := stripeAPIBase
	stripeAPIBase = srv.URL
	t.Setenv("STRIPE_SECRET_KEY", "sk_test_stub")
	t.Cleanup(func() {
		stripeAPIBase = old
		srv.Close()
	})
}

// P5-ADMIN-003 (Batch B-1, Codex BLOCK fix): the Stripe fetch must check the
// HTTP status. A 401/429/5xx error body decodes cleanly into an empty Data
// slice, so without a status check it would report $0 MRR as real Stripe data
// instead of falling back to the estimate.
func TestStripeActiveMRR_HTTPBoundary(t *testing.T) {
	const okBody = `{"has_more":false,"data":[{"id":"sub_1","items":{"data":[{"quantity":1,"price":{"unit_amount":99900,"recurring":{"interval":"month","interval_count":1}}}]}}]}`

	t.Run("200 sums real MRR", func(t *testing.T) {
		stripeStubServer(t, 200, okBody, nil)
		mrr, ok := stripeActiveMRR(context.Background(), silentRevenueLogger())
		if !ok || math.Abs(mrr-999.00) > 0.005 {
			t.Fatalf("got (%.2f, %v), want (999.00, true)", mrr, ok)
		}
	})

	for _, status := range []int{401, 403, 429, 500, 503} {
		t.Run("non-2xx falls back", func(t *testing.T) {
			stripeStubServer(t, status, `{"error":{"message":"x"}}`, nil)
			mrr, ok := stripeActiveMRR(context.Background(), silentRevenueLogger())
			if ok {
				t.Fatalf("status %d: got ok=true (mrr=%.2f), want ok=false so caller falls back to the estimate", status, mrr)
			}
		})
	}
}

func TestStripeSubscriptionForCustomer_HTTPBoundary(t *testing.T) {
	const okBody = `{"data":[{"id":"sub_1","status":"active","current_period_end":123,"items":{"data":[{"quantity":1,"price":{"unit_amount":99900,"recurring":{"interval":"month"}}}]}}]}`

	t.Run("200 returns subscription + builds customer query", func(t *testing.T) {
		var lastURL string
		stripeStubServer(t, 200, okBody, &lastURL)
		sub, ok := stripeSubscriptionForCustomer(context.Background(), silentRevenueLogger(), "cus_123")
		if !ok || sub == nil || sub.Status != "active" {
			t.Fatalf("got (%v, %v), want active subscription", sub, ok)
		}
		if !strings.Contains(lastURL, "customer=cus_123") {
			t.Fatalf("request URL %q missing customer query param", lastURL)
		}
	})

	t.Run("200 empty data = customer with no subscription", func(t *testing.T) {
		stripeStubServer(t, 200, `{"data":[]}`, nil)
		sub, ok := stripeSubscriptionForCustomer(context.Background(), silentRevenueLogger(), "cus_123")
		if !ok || sub != nil {
			t.Fatalf("got (%v, %v), want (nil, true)", sub, ok)
		}
	})

	t.Run("non-2xx falls back", func(t *testing.T) {
		stripeStubServer(t, 401, `{"error":{}}`, nil)
		if sub, ok := stripeSubscriptionForCustomer(context.Background(), silentRevenueLogger(), "cus_123"); ok || sub != nil {
			t.Fatalf("401: got (%v, %v), want (nil, false)", sub, ok)
		}
	})
}

// The pre-existing count helper had the same latent gap; fixed for consistency.
func TestStripeActiveSubscriptionCount_HTTPBoundary(t *testing.T) {
	t.Run("200 counts", func(t *testing.T) {
		stripeStubServer(t, 200, `{"has_more":false,"data":[{"id":"sub_1"},{"id":"sub_2"}]}`, nil)
		n, ok := stripeActiveSubscriptionCount(context.Background(), silentRevenueLogger())
		if !ok || n != 2 {
			t.Fatalf("got (%d, %v), want (2, true)", n, ok)
		}
	})
	t.Run("non-2xx falls back", func(t *testing.T) {
		stripeStubServer(t, 500, `boom`, nil)
		if n, ok := stripeActiveSubscriptionCount(context.Background(), silentRevenueLogger()); ok {
			t.Fatalf("500: got (%d, true), want ok=false", n)
		}
	})
}

// P5-ADMIN-003 (Batch B-1): real MRR is summed from active Stripe
// subscriptions, normalizing each recurring item to a monthly amount. The
// HTTP fetch is a thin wrapper; the normalization/summation is this pure
// function, unit-tested here without any network call.

func mItem(unitAmountCents int64, interval string, intervalCount int, qty int64) stripeSubItem {
	return stripeSubItem{
		Quantity: qty,
		Price: stripePrice{
			UnitAmount: unitAmountCents,
			Recurring:  stripeRecurring{Interval: interval, IntervalCount: intervalCount},
		},
	}
}

func sub(items ...stripeSubItem) stripeSubscription {
	s := stripeSubscription{ID: "sub_x"}
	s.Items.Data = items
	return s
}

func TestSumMonthlyMRRUSD(t *testing.T) {
	cases := []struct {
		name string
		subs []stripeSubscription
		want float64
	}{
		{"empty", nil, 0},
		{"single monthly 999", []stripeSubscription{sub(mItem(99900, "month", 1, 1))}, 999.00},
		{"annual 12000 normalizes to 1000/mo", []stripeSubscription{sub(mItem(1200000, "year", 1, 1))}, 1000.00},
		{"quantity 3 monthly", []stripeSubscription{sub(mItem(99900, "month", 1, 3))}, 2997.00},
		{"quarterly (interval_count 3) 300 -> 100/mo", []stripeSubscription{sub(mItem(30000, "month", 3, 1))}, 100.00},
		{"interval_count 0 treated as 1", []stripeSubscription{sub(mItem(99900, "month", 0, 1))}, 999.00},
		{"quantity 0 treated as 1", []stripeSubscription{sub(mItem(99900, "month", 1, 0))}, 999.00},
		{"unknown interval / one-time contributes 0", []stripeSubscription{sub(mItem(50000, "", 1, 1))}, 0},
		{"multiple items in one sub sum", []stripeSubscription{sub(mItem(99900, "month", 1, 1), mItem(1200000, "year", 1, 1))}, 1999.00},
		{"multiple subs sum", []stripeSubscription{sub(mItem(99900, "month", 1, 1)), sub(mItem(99900, "month", 1, 2))}, 2997.00},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := sumMonthlyMRRUSD(tc.subs)
			if math.Abs(got-tc.want) > 0.005 {
				t.Fatalf("sumMonthlyMRRUSD = %.4f, want %.4f", got, tc.want)
			}
		})
	}
}

// P5-ADMIN-004 (Batch B-1): the per-org drill-down renders a Stripe panel
// derived from one subscription object. orgSubscriptionFromStripe projects the
// raw Stripe shape into the safe founder-facing summary (status / monthly
// amount / renewal / cancel flag) reusing the same monthly-normalization.
func TestOrgSubscriptionFromStripe(t *testing.T) {
	s := stripeSubscription{ID: "sub_1", Status: "active", CurrentPeriodEnd: 1893456000, CancelAtPeriodEnd: true}
	s.Items.Data = []stripeSubItem{mItem(99900, "month", 1, 1)}

	got := orgSubscriptionFromStripe(s)
	if got.ID != "sub_1" {
		t.Fatalf("ID = %q, want sub_1", got.ID)
	}
	if got.Status != "active" {
		t.Fatalf("Status = %q, want active", got.Status)
	}
	if got.CurrentPeriodEnd != 1893456000 {
		t.Fatalf("CurrentPeriodEnd = %d, want 1893456000", got.CurrentPeriodEnd)
	}
	if !got.CancelAtPeriodEnd {
		t.Fatalf("CancelAtPeriodEnd = false, want true")
	}
	if math.Abs(got.MonthlyAmountUSD-999.00) > 0.005 {
		t.Fatalf("MonthlyAmountUSD = %.4f, want 999.00", got.MonthlyAmountUSD)
	}
}
