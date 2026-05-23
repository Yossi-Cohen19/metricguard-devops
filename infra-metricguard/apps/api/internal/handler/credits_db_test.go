package handler

import (
	"context"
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
