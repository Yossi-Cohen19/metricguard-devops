package handler

import (
	"context"
	"net/http"
	"testing"
)

// Item 8 (RELEASE): a duplicate checkout.session.completed for an already-active
// enterprise org with no stripe_customer_id on file must record the customer id
// carried by the webhook (so the portal link works + later invoice.* events can
// resolve the org), even though it is otherwise a no-op duplicate.
func TestWebhook_DuplicateCheckout_RecordsMissingCustomerID(t *testing.T) {
	h, done := newBillingTestHandler(t)
	defer done()
	ctx := context.Background()

	const org = "org_dupco_custid"
	const evt = "evt_test_dupco"
	seedEnterpriseOrg(t, h, org) // active enterprise, stripe_customer_id NULL
	t.Cleanup(func() { _, _ = h.db.Exec(ctx, `DELETE FROM processed_stripe_events WHERE event_id = $1`, evt) })

	// Precondition: no customer id on file.
	var before *string
	if err := h.db.QueryRow(ctx, `SELECT stripe_customer_id FROM licenses WHERE org_id = $1`, org).Scan(&before); err != nil {
		t.Fatalf("read precondition: %v", err)
	}
	if before != nil && *before != "" {
		t.Fatalf("precondition: expected NULL/empty stripe_customer_id, got %q", *before)
	}

	rec := postSignedWebhook(h, checkoutCompletedSubEvent(evt, org))
	if rec.Code != http.StatusOK {
		t.Fatalf("checkout.session.completed: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}

	var cust *string
	var tier string
	if err := h.db.QueryRow(ctx,
		`SELECT stripe_customer_id, tier FROM licenses WHERE org_id = $1`, org,
	).Scan(&cust, &tier); err != nil {
		t.Fatalf("read after webhook: %v", err)
	}
	if cust == nil || *cust != "cus_test" {
		t.Fatalf("stripe_customer_id = %v, want cus_test", cust)
	}
	if tier != "enterprise" {
		t.Fatalf("tier = %q, want enterprise (duplicate must not rotate the row)", tier)
	}
}
