package handler

import (
	"math"
	"testing"
)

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
