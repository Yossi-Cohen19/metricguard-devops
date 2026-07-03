package handler

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// seedCreditsOrg inserts an org + license row with the given wallet state and
// returns a cleanup func. Uses the master/bypass pool so RLS does not block
// the seed.
func seedCreditsOrg(t *testing.T, h *CreditsHandler, org string, credits, reserved int) {
	t.Helper()
	ctx := context.Background()
	_, _ = h.db.Exec(ctx, `DELETE FROM scan_reservations WHERE org_id = $1`, org)
	_, _ = h.db.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = h.db.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := h.db.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits, reserved_credits)
		 VALUES (digest($1,'sha256'), $2, 'credits', now()+interval '30 days', true, $3, $4)`,
		"k_"+org, org, credits, reserved,
	); err != nil {
		t.Fatalf("seed license %s: %v", org, err)
	}
	t.Cleanup(func() {
		_, _ = h.db.Exec(ctx, `DELETE FROM scan_reservations WHERE org_id = $1`, org)
		_, _ = h.db.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = h.db.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

func newReservation(t *testing.T, h *CreditsHandler, org, status string) string {
	t.Helper()
	var id string
	if err := h.db.QueryRow(context.Background(),
		`INSERT INTO scan_reservations (org_id, status) VALUES ($1, $2) RETURNING id`,
		org, status,
	).Scan(&id); err != nil {
		t.Fatalf("insert reservation: %v", err)
	}
	return id
}

func callCredits(h func(http.ResponseWriter, *http.Request), org, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	req = req.WithContext(context.WithValue(context.Background(), orgIDKey, org))
	rec := httptest.NewRecorder()
	h(rec, req)
	return rec
}

func reservedCredits(t *testing.T, h *CreditsHandler, org string) int {
	t.Helper()
	var n int
	if err := h.db.QueryRow(context.Background(),
		`SELECT reserved_credits FROM licenses WHERE org_id = $1`, org,
	).Scan(&n); err != nil {
		t.Fatalf("read reserved_credits: %v", err)
	}
	return n
}

func reservationStatus(t *testing.T, h *CreditsHandler, id string) string {
	t.Helper()
	var s string
	if err := h.db.QueryRow(context.Background(),
		`SELECT status FROM scan_reservations WHERE id = $1`, id,
	).Scan(&s); err != nil {
		t.Fatalf("read reservation status: %v", err)
	}
	return s
}

func uploadReceiptForReservation(t *testing.T, h *CreditsHandler, reservationID string) (string, string) {
	t.Helper()
	var id, status string
	if err := h.db.QueryRow(context.Background(),
		`SELECT id, status FROM upload_receipts WHERE reservation_id = $1`,
		reservationID,
	).Scan(&id, &status); err != nil {
		t.Fatalf("read upload receipt: %v", err)
	}
	return id, status
}

func TestCredits_Reserve_InsufficientCreditsCarriesNoCreditsReason(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditreserve_reason"
	seedCreditsOrg(t, h, org, 0, 0)

	rec := callCredits(h.Reserve, org, `{}`)
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("Reserve: got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatalf("decode Reserve 402 response: %v", err)
	}
	if body["error"] != "insufficient credits" {
		t.Fatalf("error = %q, want insufficient credits", body["error"])
	}
	if body["reason"] != "no_credits" {
		t.Fatalf("reason = %q, want no_credits", body["reason"])
	}
	if body["message"] == "" {
		t.Fatalf("message missing from Reserve 402 response: %+v", body)
	}
}

// TestCredits_Release_ReturnsHold proves /credits/release frees a pending
// reservation's hold (reserved_credits decremented, status flipped to expired).
func TestCredits_Release_ReturnsHold(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditrelease"
	seedCreditsOrg(t, h, org, 5, 1)
	resID := newReservation(t, h, org, "pending")

	rec := callCredits(h.Release, org, `{"reservation_id":"`+resID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("Release: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}
	if got := reservedCredits(t, h, org); got != 0 {
		t.Fatalf("reserved_credits after release = %d, want 0", got)
	}
	if got := reservationStatus(t, h, resID); got != "expired" {
		t.Fatalf("reservation status after release = %q, want expired", got)
	}
}

// TestCredits_Release_Idempotent proves a second release (or a race with the
// expiry sweep) is a no-op: 409 and the hold is not driven negative.
func TestCredits_Release_Idempotent(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditrelease2"
	seedCreditsOrg(t, h, org, 5, 1)
	resID := newReservation(t, h, org, "pending")

	if rec := callCredits(h.Release, org, `{"reservation_id":"`+resID+`"}`); rec.Code != http.StatusOK {
		t.Fatalf("first Release: got %d want 200", rec.Code)
	}
	rec := callCredits(h.Release, org, `{"reservation_id":"`+resID+`"}`)
	if rec.Code != http.StatusConflict {
		t.Fatalf("second Release: got %d want 409", rec.Code)
	}
	if got := reservedCredits(t, h, org); got != 0 {
		t.Fatalf("reserved_credits after double release = %d, want 0 (not negative)", got)
	}
}

// TestCredits_Complete_AlreadyCompleted_Idempotent200 proves the E1 Issue 1
// fix: completing an already-completed reservation returns 200 idempotent
// success (not 409), so a CLI retry after a network blip is not mis-billed
// as a dispute.
func TestCredits_Complete_AlreadyCompleted_Idempotent200(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditcomplete"
	seedCreditsOrg(t, h, org, 5, 1)
	resID := newReservation(t, h, org, "completed") // simulate first delivery already completed

	rec := callCredits(h.Complete, org, `{"reservation_id":"`+resID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("Complete on already-completed: got %d want 200 idempotent (%s)", rec.Code, rec.Body.String())
	}
	var body struct {
		OK            bool   `json:"ok"`
		UploadReceipt string `json:"upload_receipt"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatalf("decode Complete response: %v", err)
	}
	if !body.OK || !strings.HasPrefix(body.UploadReceipt, "mgr_") {
		t.Fatalf("Complete response missing receipt: %+v", body)
	}
	if got, status := uploadReceiptForReservation(t, h, resID); got != body.UploadReceipt || status != "pending" {
		t.Fatalf("receipt row got (%q,%q), want (%q,pending)", got, status, body.UploadReceipt)
	}
}

func TestCredits_Complete_MintsSingleUseUploadReceipt(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditreceipt"
	seedCreditsOrg(t, h, org, 5, 1)
	resID := newReservation(t, h, org, "pending")

	rec := callCredits(h.Complete, org, `{"reservation_id":"`+resID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("Complete: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}
	var body struct {
		OK            bool   `json:"ok"`
		UploadReceipt string `json:"upload_receipt"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatalf("decode Complete response: %v", err)
	}
	if !body.OK {
		t.Fatalf("Complete ok=false: %+v", body)
	}
	if !strings.HasPrefix(body.UploadReceipt, "mgr_") || len(body.UploadReceipt) < 36 {
		t.Fatalf("upload_receipt = %q, want mgr_ opaque token", body.UploadReceipt)
	}
	if got, status := uploadReceiptForReservation(t, h, resID); got != body.UploadReceipt || status != "pending" {
		t.Fatalf("receipt row got (%q,%q), want (%q,pending)", got, status, body.UploadReceipt)
	}
}

// TestCredits_Complete_FloorsReservedAtZero proves the rank=37 fix: when
// Complete runs against a reservation whose hold was already released (e.g.
// the expiry sweep raced with the CLI's complete call), the wallet UPDATE
// must NOT drive reserved_credits negative. GREATEST(0, reserved_credits - 1)
// keeps the CHECK constraint happy and lets the deduction (credits = credits
// - 1) succeed instead of 500-ing on a CHECK violation. credits itself stays
// unfloored — going negative there means we mis-billed and should fail loud.
func TestCredits_Complete_FloorsReservedAtZero(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditfloor"
	// credits=1 so the credits - 1 = 0 update succeeds the CHECK (credits >= 0);
	// reserved_credits=0 simulates "hold already released" — Complete should
	// floor the decrement instead of raising CHECK (reserved_credits >= 0).
	seedCreditsOrg(t, h, org, 1, 0)
	resID := newReservation(t, h, org, "pending")

	rec := callCredits(h.Complete, org, `{"reservation_id":"`+resID+`"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("Complete with reserved=0: got %d want 200 (%s)", rec.Code, rec.Body.String())
	}
	// Wallet state: credits deducted to 0, reserved_credits floored at 0.
	var credits, reserved int
	if err := h.db.QueryRow(context.Background(),
		`SELECT credits, reserved_credits FROM licenses WHERE org_id = $1`, org,
	).Scan(&credits, &reserved); err != nil {
		t.Fatalf("read wallet: %v", err)
	}
	if credits != 0 {
		t.Fatalf("credits after Complete = %d, want 0", credits)
	}
	if reserved != 0 {
		t.Fatalf("reserved_credits after Complete = %d, want 0 (not -1)", reserved)
	}
}

// TestCredits_Complete_NotFound_409 proves a genuine miss (no such
// reservation for this org) still returns 409 — the disambiguation must not
// swallow real failures.
func TestCredits_Complete_NotFound_409(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewCreditsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))

	const org = "org_creditmiss"
	seedCreditsOrg(t, h, org, 5, 0)

	rec := callCredits(h.Complete, org, `{"reservation_id":"00000000-0000-0000-0000-000000000000"}`)
	if rec.Code != http.StatusConflict {
		t.Fatalf("Complete on missing reservation: got %d want 409 (%s)", rec.Code, rec.Body.String())
	}
}
