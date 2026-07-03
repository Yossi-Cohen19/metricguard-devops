package middleware

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/handler"
)

// Gate 0 #4 (post-R923 INFRA-001): RequireCreditOrPro must NOT honor an
// X-MG-Reservation-Id header unless the reservation actually belongs to the
// uploading org and is still a live (pending, unexpired) hold. These tests
// prove a zero-credit org cannot bypass billing with a forged / completed /
// expired / cross-org / malformed reservation header.
//
// Skipped unless MG_TEST_DB_DSN points at a migrated PostgreSQL (005_credits
// + orgs). Run: `make local-up` then
// `MG_TEST_DB_DSN=postgres://… go test ./internal/middleware -run TestReservation`.

func reservationTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping reservation-bypass DB test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Skipf("cannot connect to MG_TEST_DB_DSN: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("cannot ping MG_TEST_DB_DSN: %v", err)
	}
	return pool
}

func seedCreditsOrgMW(t *testing.T, pool *pgxpool.Pool, org string, credits, reserved int) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM scan_reservations WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, credits, reserved_credits)
		 VALUES (digest($1,'sha256'), $2, 'credits', now()+interval '30 days', true, $3, $4)`,
		"k_"+org, org, credits, reserved,
	); err != nil {
		t.Fatalf("seed license %s: %v", org, err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM scan_reservations WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

// insertReservation inserts a reservation with explicit status + expiry and
// returns its id.
func insertReservation(t *testing.T, pool *pgxpool.Pool, org, status string, expiresAt time.Time) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO scan_reservations (org_id, status, expires_at) VALUES ($1, $2, $3) RETURNING id`,
		org, status, expiresAt,
	).Scan(&id); err != nil {
		t.Fatalf("insert reservation: %v", err)
	}
	return id
}

// callUpload drives RequireCreditOrPro with a credits-tier org and an optional
// reservation header. It returns the recorder plus whether the wrapped handler
// (the "upload") was reached and the reservation id it saw in context.
func callUpload(pool *pgxpool.Pool, org, reservationHeader string) (*httptest.ResponseRecorder, *bool, *string) {
	return callUploadWithReceipt(pool, org, reservationHeader, "")
}

func callUploadWithReceipt(pool *pgxpool.Pool, org, reservationHeader, receiptHeader string) (*httptest.ResponseRecorder, *bool, *string) {
	rec, reached, seenResID, _ := callUploadWithReceiptContext(pool, org, reservationHeader, receiptHeader)
	return rec, reached, seenResID
}

func callUploadWithReceiptContext(pool *pgxpool.Pool, org, reservationHeader, receiptHeader string) (*httptest.ResponseRecorder, *bool, *string, *string) {
	reached := false
	seenResID := ""
	seenReceiptID := ""
	sink := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached = true
		seenResID, _ = r.Context().Value(handler.ReservationIDKey()).(string)
		seenReceiptID, _ = r.Context().Value(handler.UploadReceiptIDKey()).(string)
		w.WriteHeader(http.StatusCreated)
	})
	mw := RequireCreditOrPro(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	h := mw(sink)

	req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", nil)
	ctx := context.WithValue(req.Context(), handler.TierKey(), "credits")
	ctx = context.WithValue(ctx, handler.OrgIDKey(), org)
	req = req.WithContext(ctx)
	if reservationHeader != "" {
		req.Header.Set("X-MG-Reservation-Id", reservationHeader)
	}
	if receiptHeader != "" {
		req.Header.Set("X-MG-Scan-Receipt", receiptHeader)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec, &reached, &seenResID, &seenReceiptID
}

func insertUploadReceipt(t *testing.T, pool *pgxpool.Pool, org, reservationID string) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO upload_receipts (org_id, reservation_id) VALUES ($1, $2) RETURNING id`,
		org, reservationID,
	).Scan(&id); err != nil {
		t.Fatalf("insert upload receipt: %v", err)
	}
	return id
}

func TestReservation_ZeroCredit_ForgedRandomHeader_Rejected(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_forged"
	seedCreditsOrgMW(t, pool, org, 0, 0)

	// A random but well-formed UUID that does not exist.
	rec, reached, _ := callUpload(pool, org, "00000000-0000-0000-0000-000000000000")
	if *reached {
		t.Fatal("upload handler was reached — forged reservation bypassed billing")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
}

func TestReservation_ZeroCredit_MalformedHeader_Rejected(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_malformed"
	seedCreditsOrgMW(t, pool, org, 0, 0)

	rec, reached, _ := callUpload(pool, org, "not-a-uuid")
	if *reached {
		t.Fatal("upload handler was reached — malformed reservation bypassed billing")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
}

func TestReservation_ZeroCredit_CompletedReservation_Rejected(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_completed"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))

	rec, reached, _ := callUpload(pool, org, resID)
	if *reached {
		t.Fatal("upload handler was reached — already-completed reservation reused")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
}

func TestReservation_ZeroCredit_ExpiredReservation_Rejected(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_expired"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "pending", time.Now().Add(-time.Hour))

	rec, reached, _ := callUpload(pool, org, resID)
	if *reached {
		t.Fatal("upload handler was reached — expired reservation reused")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
}

func TestReservation_CrossOrgReservation_Rejected(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const victim = "org_resv_victim"
	const attacker = "org_resv_attacker"
	seedCreditsOrgMW(t, pool, victim, 5, 1)
	seedCreditsOrgMW(t, pool, attacker, 0, 0)
	// A real, pending, unexpired reservation belonging to the victim.
	victimRes := insertReservation(t, pool, victim, "pending", time.Now().Add(time.Hour))

	rec, reached, _ := callUpload(pool, attacker, victimRes)
	if *reached {
		t.Fatal("attacker reached upload using the victim's reservation")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
	// Victim's hold must be untouched.
	var status string
	_ = pool.QueryRow(context.Background(),
		`SELECT status FROM scan_reservations WHERE id = $1`, victimRes).Scan(&status)
	if status != "pending" {
		t.Fatalf("victim reservation status = %q, want pending", status)
	}
}

func TestReservation_ConcurrentDoubleUse_OnlyOneSucceeds(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_concurrent"
	// Exactly one credit, fully held by the single pending reservation
	// (spendable = credits - reserved = 0). The ONLY way to upload is to claim
	// that reservation, so two concurrent uploads using the same id must not
	// both succeed — that is the INFRA-001 double-use race.
	seedCreditsOrgMW(t, pool, org, 1, 1)
	resID := insertReservation(t, pool, org, "pending", time.Now().Add(time.Hour))

	const n = 6
	var wg sync.WaitGroup
	reached := make([]bool, n)
	codes := make([]int, n)
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start // release all goroutines at once to maximize contention
			rec, r, _ := callUpload(pool, org, resID)
			reached[i] = *r
			codes[i] = rec.Code
		}(i)
	}
	close(start)
	wg.Wait()

	got := 0
	for _, r := range reached {
		if r {
			got++
		}
	}
	if got != 1 {
		t.Fatalf("exactly one concurrent upload must pass the gate, got %d (codes=%v)", got, codes)
	}

	// Exactly one credit consumed; reserved hold released.
	var credits, reserved int
	if err := pool.QueryRow(context.Background(),
		`SELECT credits, reserved_credits FROM licenses WHERE org_id = $1`, org,
	).Scan(&credits, &reserved); err != nil {
		t.Fatalf("read wallet: %v", err)
	}
	if credits != 0 || reserved != 0 {
		t.Fatalf("after concurrent double-use: credits=%d reserved=%d, want 0/0 (one and only one charge)", credits, reserved)
	}
	// The reservation is consumed exactly once.
	var status string
	_ = pool.QueryRow(context.Background(),
		`SELECT status FROM scan_reservations WHERE id = $1`, resID).Scan(&status)
	if status != "completed" {
		t.Fatalf("reservation status = %q, want completed", status)
	}
}

func TestReservation_OwnValidPending_PassesThrough(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_valid"
	seedCreditsOrgMW(t, pool, org, 5, 1)
	resID := insertReservation(t, pool, org, "pending", time.Now().Add(time.Hour))

	rec, reached, seen := callUpload(pool, org, resID)
	if !*reached {
		t.Fatalf("valid own reservation was not honored: %d (%s)", rec.Code, rec.Body.String())
	}
	if rec.Code != http.StatusCreated {
		t.Fatalf("got %d want 201", rec.Code)
	}
	if *seen != resID {
		t.Fatalf("reservation id in context = %q, want %q", *seen, resID)
	}
}

func TestUploadReceipt_ValidReceiptSkipsMeteringOnce(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_receipt_valid"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)

	rec, reached, seen, seenReceipt := callUploadWithReceiptContext(pool, org, "", receipt)
	if !*reached {
		t.Fatalf("valid receipt was not honored: %d (%s)", rec.Code, rec.Body.String())
	}
	if rec.Code != http.StatusCreated {
		t.Fatalf("got %d want 201", rec.Code)
	}
	if *seen != "" {
		t.Fatalf("receipt path must not stamp a reservation id, got %q", *seen)
	}
	if *seenReceipt != receipt {
		t.Fatalf("receipt id in context = %q, want %q", *seenReceipt, receipt)
	}

	var status string
	if err := pool.QueryRow(context.Background(),
		`SELECT status FROM upload_receipts WHERE id = $1`, receipt).Scan(&status); err != nil {
		t.Fatalf("read receipt status: %v", err)
	}
	if status != "redeemed" {
		t.Fatalf("receipt status = %q, want redeemed", status)
	}

	rec, reached, _ = callUploadWithReceipt(pool, org, "", receipt)
	if *reached {
		t.Fatal("reused receipt bypassed metering")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("reused receipt got %d want 402 (%s)", rec.Code, rec.Body.String())
	}
}

func TestUploadReceipt_CrossOrgFallsBackToMeteredPath(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const victim = "org_receipt_victim"
	const attacker = "org_receipt_attacker"
	seedCreditsOrgMW(t, pool, victim, 0, 0)
	seedCreditsOrgMW(t, pool, attacker, 0, 0)
	resID := insertReservation(t, pool, victim, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, victim, resID)

	rec, reached, _ := callUploadWithReceipt(pool, attacker, "", receipt)
	if *reached {
		t.Fatal("cross-org receipt bypassed metering")
	}
	if rec.Code != http.StatusPaymentRequired {
		t.Fatalf("cross-org receipt got %d want 402 (%s)", rec.Code, rec.Body.String())
	}

	var status string
	if err := pool.QueryRow(context.Background(),
		`SELECT status FROM upload_receipts WHERE id = $1`, receipt).Scan(&status); err != nil {
		t.Fatalf("read receipt status: %v", err)
	}
	if status != "pending" {
		t.Fatalf("victim receipt status = %q, want pending", status)
	}
}
