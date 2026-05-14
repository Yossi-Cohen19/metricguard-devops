// Regression test for G1-04 — POST /api/v1/billing/portal must NOT
// read customer_id from the request body. The pre-Sprint-29 handler
// trusted whatever `customer_id` the caller sent — any authenticated
// org could pass another org's `cus_...` and receive a Stripe-signed
// portal URL granting access to that other org's invoices, payment
// method, and subscription-cancel controls.
//
// We can't drive a real Stripe call in unit tests (no API key, and
// no test stripe server), so this test focuses on the *gate*: an
// unauthenticated caller (no org_id in context) must get 401. The
// body-trust regression is structurally prevented by the change —
// `req struct { CustomerID string }` no longer exists in
// CreatePortal — but we additionally assert that a request which
// SENDS a body field gets the same response as a request that
// doesn't, i.e. the body is fully ignored at the gate level.
package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCreatePortal_RequiresOrgContext(t *testing.T) {
	h := &BillingHandler{}

	// Body is the legacy shape an attacker would have used pre-S29
	// to hijack another org's portal.
	body := strings.NewReader(`{"customer_id":"cus_someoneelse"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/billing/portal", body)
	w := httptest.NewRecorder()

	h.CreatePortal(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without org context, got %d body=%s", w.Code, w.Body.String())
	}
}

func TestCreatePortal_IgnoresBodyCustomerID(t *testing.T) {
	// We can't reach the Stripe call without a DB pool. Instead,
	// assert that the response code for a "body sent" call is the
	// SAME as the "no body sent" call when both lack org context.
	// If a future refactor re-introduces a body-trust read on the
	// pre-auth path, this test diverges.
	h := &BillingHandler{}

	noBody := httptest.NewRequest(http.MethodPost, "/api/v1/billing/portal", strings.NewReader(``))
	withBody := httptest.NewRequest(http.MethodPost, "/api/v1/billing/portal",
		strings.NewReader(`{"customer_id":"cus_attacker_target"}`))

	wA := httptest.NewRecorder()
	wB := httptest.NewRecorder()
	h.CreatePortal(wA, noBody)
	h.CreatePortal(wB, withBody)

	if wA.Code != wB.Code {
		t.Fatalf("response code must not depend on body customer_id: noBody=%d withBody=%d",
			wA.Code, wB.Code)
	}
	if wA.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for both, got %d", wA.Code)
	}
}
