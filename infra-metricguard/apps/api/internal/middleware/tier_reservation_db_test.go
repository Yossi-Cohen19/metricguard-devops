package middleware

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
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
	return reservationTestPoolWithMaxConns(t, 0)
}

func reservationTestPoolWithMaxConns(t *testing.T, maxConns int32) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping reservation-bypass DB test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Skipf("cannot parse MG_TEST_DB_DSN: %v", err)
	}
	if maxConns > 0 {
		config.MaxConns = maxConns
	}
	pool, err := pgxpool.NewWithConfig(ctx, config)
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
	_, _ = pool.Exec(ctx, `DELETE FROM sarif_upload_idempotency WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM upload_receipts WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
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
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_upload_idempotency WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM upload_receipts WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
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
	return callUploadWithAllHeaders(pool, org, reservationHeader, receiptHeader, "")
}

func callUploadWithAllHeaders(pool *pgxpool.Pool, org, reservationHeader, receiptHeader, idempotencyKey string) (*httptest.ResponseRecorder, *bool, *string, *string) {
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
	if idempotencyKey != "" {
		req.Header.Set("X-MG-Idempotency-Key", idempotencyKey)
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
	if rec.Code != http.StatusConflict {
		t.Fatalf("got %d want 409 (%s)", rec.Code, rec.Body.String())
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
	if rec.Code != http.StatusConflict {
		t.Fatalf("got %d want 409 (%s)", rec.Code, rec.Body.String())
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
	if rec.Code != http.StatusConflict {
		t.Fatalf("got %d want 409 (%s)", rec.Code, rec.Body.String())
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
	if rec.Code != http.StatusConflict {
		t.Fatalf("got %d want 409 (%s)", rec.Code, rec.Body.String())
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
	if rec.Code != http.StatusConflict {
		t.Fatalf("got %d want 409 (%s)", rec.Code, rec.Body.String())
	}
	// Victim's hold must be untouched.
	var status string
	_ = pool.QueryRow(context.Background(),
		`SELECT status FROM scan_reservations WHERE id = $1`, victimRes).Scan(&status)
	if status != "pending" {
		t.Fatalf("victim reservation status = %q, want pending", status)
	}
}

func TestReservation_ConcurrentValidationDoesNotConsume(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_resv_concurrent"
	// The gate is intentionally validation-only. The handler transaction is the
	// sole consumer, so concurrent validation cannot strand a charge if a
	// worker dies before report storage.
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
	if got != n {
		t.Fatalf("all concurrent validations should reach the atomic handler, got %d (codes=%v)", got, codes)
	}

	// Validation never changes the wallet or reservation.
	var credits, reserved int
	if err := pool.QueryRow(context.Background(),
		`SELECT credits, reserved_credits FROM licenses WHERE org_id = $1`, org,
	).Scan(&credits, &reserved); err != nil {
		t.Fatalf("read wallet: %v", err)
	}
	if credits != 1 || reserved != 1 {
		t.Fatalf("after validation: credits=%d reserved=%d, want 1/1", credits, reserved)
	}
	// The reservation is consumed exactly once.
	var status string
	_ = pool.QueryRow(context.Background(),
		`SELECT status FROM scan_reservations WHERE id = $1`, resID).Scan(&status)
	if status != "pending" {
		t.Fatalf("reservation status = %q, want pending", status)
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

func TestUploadReceipt_ValidReceiptPassesWithoutGateMutation(t *testing.T) {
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
	if status != "pending" {
		t.Fatalf("receipt status = %q, want pending until atomic handler storage", status)
	}

	rec, reached, _ = callUploadWithReceipt(pool, org, "", receipt)
	if !*reached || rec.Code != http.StatusCreated {
		t.Fatalf("second validation got %d reached=%v; handler must arbitrate atomically", rec.Code, *reached)
	}
}

func TestUploadReceipt_CrossOrgRejectedWithoutMeteredFallback(t *testing.T) {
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
	if rec.Code != http.StatusConflict {
		t.Fatalf("cross-org receipt got %d want 409 (%s)", rec.Code, rec.Body.String())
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

func TestUploadReceipt_MalformedRejectedWithoutMeteredFallback(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_receipt_malformed"
	seedCreditsOrgMW(t, pool, org, 1, 0)
	rec, reached, _ := callUploadWithReceipt(pool, org, "", "not-a-receipt")
	if *reached {
		t.Fatal("malformed receipt reached upload handler")
	}
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "upload_conflict") {
		t.Fatalf("status=%d body=%s, want generic 409", rec.Code, rec.Body.String())
	}
	var credits int
	if err := pool.QueryRow(context.Background(),
		`SELECT credits FROM licenses WHERE org_id = $1`, org,
	).Scan(&credits); err != nil {
		t.Fatalf("read wallet: %v", err)
	}
	if credits != 1 {
		t.Fatalf("malformed receipt fell back to metering: credits=%d", credits)
	}
}

func TestUploadReceipt_RedeemedReceiptReturnsGenericConflict(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_receipt_redeemed"
	seedCreditsOrgMW(t, pool, org, 1, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)
	if _, err := pool.Exec(context.Background(),
		`UPDATE upload_receipts SET status = 'redeemed', redeemed_at = NOW()
		 WHERE id = $1`, receipt,
	); err != nil {
		t.Fatalf("redeem receipt: %v", err)
	}
	rec, reached, _ := callUploadWithReceipt(pool, org, "", receipt)
	if *reached || rec.Code != http.StatusConflict ||
		!strings.Contains(rec.Body.String(), "upload_conflict") {
		t.Fatalf("reached=%v status=%d body=%s, want generic 409", *reached, rec.Code, rec.Body.String())
	}
}

func TestUploadIdentityValidationDBFailureReturnsRetryable503(t *testing.T) {
	pool := reservationTestPool(t)
	pool.Close()
	reached := false
	sink := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached = true
		w.WriteHeader(http.StatusCreated)
	})
	h := RequireCreditOrPro(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))(sink)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", nil)
	ctx := context.WithValue(req.Context(), handler.TierKey(), "credits")
	ctx = context.WithValue(ctx, handler.OrgIDKey(), "org_db_unavailable")
	req = req.WithContext(ctx)
	req.Header.Set("X-MG-Scan-Receipt", "mgr_"+strings.Repeat("a", 64))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if reached {
		t.Fatal("DB validation failure reached upload handler")
	}
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status=%d body=%s, want 503", rec.Code, rec.Body.String())
	}
}

func TestUploadIdempotency_ReplayPrecedesRedeemedReceipt(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_upload_idem_replay"
	const reportID = "00000000-0000-0000-0000-000000000901"
	const key = "mgu_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)
	ctx := context.Background()
	if _, err := pool.Exec(ctx,
		`UPDATE upload_receipts SET status = 'redeemed', redeemed_at = NOW() WHERE id = $1`,
		receipt,
	); err != nil {
		t.Fatalf("redeem receipt: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports
		 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
		 VALUES ($1, $2, 'acme/replay', '', '', 'metricguard', '{}'::jsonb)`,
		reportID, org,
	); err != nil {
		t.Fatalf("insert report: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, state, report_id, response_status, response_message)
		 VALUES ($1, $2, 'completed', $3, 201, 'report stored')`,
		org, key, reportID,
	); err != nil {
		t.Fatalf("insert idempotency result: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_upload_idempotency WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
	})

	rec, reached, _, _ := callUploadWithAllHeaders(pool, org, "", receipt, key)
	if *reached {
		t.Fatal("replayed request reached upload handler")
	}
	if rec.Code != http.StatusCreated {
		t.Fatalf("replay status=%d body=%s, want 201", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode replay: %v", err)
	}
	if body["id"] != reportID || body["message"] != "report stored" {
		t.Fatalf("replay body=%v", body)
	}
}

func TestUploadIdempotency_ExpiredStoredAttemptRecoversBeforeReceiptCheck(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_upload_idem_stored_recovery"
	const reportID = "00000000-0000-0000-0000-000000000910"
	const key = "mgu_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)
	ctx := context.Background()
	if _, err := pool.Exec(ctx,
		`UPDATE upload_receipts SET status = 'redeemed', redeemed_at = NOW()
		 WHERE id = $1`, receipt,
	); err != nil {
		t.Fatalf("redeem receipt: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports
		 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
		 VALUES ($1, $2, 'acme/stored-recovery', '', '', 'metricguard', '{}'::jsonb)`,
		reportID, org,
	); err != nil {
		t.Fatalf("insert report: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, state, report_id, lease_expires_at)
		 VALUES ($1, $2, 'stored', $3, NOW() - INTERVAL '1 second')`,
		org, key, reportID,
	); err != nil {
		t.Fatalf("insert stored idempotency: %v", err)
	}

	rec, reached, _, _ := callUploadWithAllHeaders(pool, org, "", receipt, key)
	if *reached {
		t.Fatal("recovered stored attempt reached upload handler")
	}
	if rec.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rec.Code, rec.Body.String())
	}
	var state string
	if err := pool.QueryRow(ctx,
		`SELECT state FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2`, org, key,
	).Scan(&state); err != nil {
		t.Fatalf("read recovered state: %v", err)
	}
	if state != "completed" {
		t.Fatalf("recovered state=%q, want completed", state)
	}
}

func TestUploadIdempotency_ConcurrentReceiptRetryStoresOnce(t *testing.T) {
	// MaxConns=1 is the regression boundary for the former advisory-lock
	// design, which held the only connection and then deadlocked on nested
	// receipt/handler queries.
	pool := reservationTestPoolWithMaxConns(t, 1)
	defer pool.Close()
	const org = "org_upload_idem_concurrent"
	const reportID = "00000000-0000-0000-0000-000000000902"
	const key = "mgu_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)
	ctx := context.Background()
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_upload_idempotency WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
	})

	var mu sync.Mutex
	reached := 0
	sink := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		reached++
		mu.Unlock()
		time.Sleep(75 * time.Millisecond)
		if _, err := pool.Exec(r.Context(),
			`INSERT INTO sarif_reports
			 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
			 VALUES ($1, $2, 'acme/concurrent', '', '', 'metricguard', '{}'::jsonb)`,
			reportID, org,
		); err != nil {
			t.Errorf("insert report: %v", err)
		}
		if _, err := pool.Exec(r.Context(),
			`UPDATE upload_receipts
			 SET status = 'redeemed', redeemed_at = NOW()
			 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
			receipt, org,
		); err != nil {
			t.Errorf("redeem receipt: %v", err)
		}
		if _, err := pool.Exec(r.Context(),
			`UPDATE sarif_upload_idempotency
			 SET state = 'completed', report_id = $3, response_status = 201,
			     response_message = 'report stored', updated_at = NOW()
			 WHERE org_id = $1 AND idempotency_key = $2`,
			org, key, reportID,
		); err != nil {
			t.Errorf("complete idempotency: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"id":"`+reportID+`","message":"report stored"}`)
	})
	mw := RequireCreditOrPro(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	h := mw(sink)

	const n = 4
	start := make(chan struct{})
	results := make([]*httptest.ResponseRecorder, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", nil)
			reqCtx := context.WithValue(req.Context(), handler.TierKey(), "credits")
			reqCtx = context.WithValue(reqCtx, handler.OrgIDKey(), org)
			req = req.WithContext(reqCtx)
			req.Header.Set("X-MG-Scan-Receipt", receipt)
			req.Header.Set("X-MG-Idempotency-Key", key)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			results[i] = rec
		}(i)
	}
	close(start)
	wg.Wait()

	mu.Lock()
	gotReached := reached
	mu.Unlock()
	if gotReached != 1 {
		t.Fatalf("upload handler reached %d times, want 1", gotReached)
	}
	for i, rec := range results {
		if rec.Code != http.StatusCreated {
			t.Fatalf("request %d status=%d body=%s", i, rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("request %d decode: %v", i, err)
		}
		if body["id"] != reportID || body["message"] != "report stored" {
			t.Fatalf("request %d body=%v", i, body)
		}
	}
	var reports int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM sarif_reports WHERE org_id = $1`, org,
	).Scan(&reports); err != nil {
		t.Fatalf("count reports: %v", err)
	}
	if reports != 1 {
		t.Fatalf("reports=%d, want 1", reports)
	}
}

func TestUploadIdempotency_HeartbeatPreventsLiveOwnerTakeover(t *testing.T) {
	oldLease := uploadIdempotencyLease
	oldHeartbeat := uploadIdempotencyHeartbeatInterval
	oldWait := uploadIdempotencyWait
	oldPoll := uploadIdempotencyPollInterval
	uploadIdempotencyLease = 80 * time.Millisecond
	uploadIdempotencyHeartbeatInterval = 10 * time.Millisecond
	uploadIdempotencyWait = time.Second
	uploadIdempotencyPollInterval = 5 * time.Millisecond
	t.Cleanup(func() {
		uploadIdempotencyLease = oldLease
		uploadIdempotencyHeartbeatInterval = oldHeartbeat
		uploadIdempotencyWait = oldWait
		uploadIdempotencyPollInterval = oldPoll
	})

	pool := reservationTestPoolWithMaxConns(t, 3)
	t.Cleanup(pool.Close)
	const org = "org_upload_idem_slow_live"
	const reportID = "00000000-0000-0000-0000-000000000903"
	const key = "mgu_cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)
	ctx := context.Background()
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_upload_idempotency WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
	})

	entered := make(chan struct{})
	var once sync.Once
	var mu sync.Mutex
	reached := 0
	sink := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		reached++
		mu.Unlock()
		once.Do(func() { close(entered) })

		// Stay live for more than three initial lease periods. The heartbeat
		// must keep ownership, so the retry waits and replays instead of
		// consuming the receipt or invoking storage/parsing again.
		time.Sleep(260 * time.Millisecond)
		owner, _ := r.Context().Value(handler.UploadIdempotencyOwnerKey()).(string)
		if _, err := pool.Exec(r.Context(),
			`INSERT INTO sarif_reports
			 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
			 VALUES ($1, $2, 'acme/slow-live', '', '', 'metricguard', '{}'::jsonb)`,
			reportID, org,
		); err != nil {
			t.Errorf("insert report: %v", err)
		}
		if _, err := pool.Exec(r.Context(),
			`UPDATE upload_receipts
			 SET status = 'redeemed', redeemed_at = NOW()
			 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
			receipt, org,
		); err != nil {
			t.Errorf("redeem receipt: %v", err)
		}
		tag, err := pool.Exec(r.Context(),
			`UPDATE sarif_upload_idempotency
			 SET state = 'completed', report_id = $4, response_status = 201,
			     response_message = 'report stored', updated_at = NOW()
			 WHERE org_id = $1 AND idempotency_key = $2
			   AND owner_token = $3 AND state = 'processing'`,
			org, key, owner, reportID,
		)
		if err != nil || tag.RowsAffected() != 1 {
			t.Errorf("finalize live owner: rows=%d err=%v", tag.RowsAffected(), err)
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"id":"`+reportID+`","message":"report stored"}`)
	})
	h := RequireCreditOrPro(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))(sink)

	request := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", nil)
		reqCtx := context.WithValue(req.Context(), handler.TierKey(), "credits")
		reqCtx = context.WithValue(reqCtx, handler.OrgIDKey(), org)
		req = req.WithContext(reqCtx)
		req.Header.Set("X-MG-Scan-Receipt", receipt)
		req.Header.Set("X-MG-Idempotency-Key", key)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	firstDone := make(chan *httptest.ResponseRecorder, 1)
	go func() { firstDone <- request() }()
	<-entered
	second := request()
	first := <-firstDone
	for i, rec := range []*httptest.ResponseRecorder{first, second} {
		if rec.Code != http.StatusCreated {
			t.Fatalf("request %d status=%d body=%s", i, rec.Code, rec.Body.String())
		}
	}
	mu.Lock()
	gotReached := reached
	mu.Unlock()
	if gotReached != 1 {
		t.Fatalf("slow live upload handler reached %d times, want 1", gotReached)
	}
	var reports, redeemed, pendingReservations int
	if err := pool.QueryRow(ctx,
		`SELECT
		 (SELECT count(*) FROM sarif_reports WHERE org_id = $1),
		 (SELECT count(*) FROM upload_receipts WHERE id = $2 AND status = 'redeemed'),
		 (SELECT count(*) FROM scan_reservations WHERE org_id = $1 AND status = 'pending')`,
		org, receipt,
	).Scan(&reports, &redeemed, &pendingReservations); err != nil {
		t.Fatalf("read slow-owner effects: %v", err)
	}
	if reports != 1 || redeemed != 1 || pendingReservations != 0 {
		t.Fatalf(
			"effects reports=%d redeemed=%d pending_reservations=%d, want 1/1/0",
			reports, redeemed, pendingReservations,
		)
	}
}

func TestUploadIdempotency_ExpiredOwnerCannotClearOrFinalizeTakeover(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_upload_idem_stale_owner"
	const reportID = "00000000-0000-0000-0000-000000000904"
	const key = "mgu_dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
	const staleOwner = "00000000-0000-0000-0000-000000000905"
	seedCreditsOrgMW(t, pool, org, 1, 0)
	ctx := context.Background()
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, owner_token, lease_expires_at)
		 VALUES ($1, $2, $3, NOW() - INTERVAL '1 second')`,
		org, key, staleOwner,
	); err != nil {
		t.Fatalf("seed stale owner: %v", err)
	}

	claim, replay, err := acquireUploadIdempotency(ctx, pool, org, key)
	if err != nil || claim == nil || replay != nil {
		t.Fatalf("takeover claim=%#v replay=%#v err=%v", claim, replay, err)
	}
	(&uploadIdempotencyClaim{orgID: org, key: key, owner: staleOwner}).clear(pool)
	var owner string
	if err := pool.QueryRow(ctx,
		`SELECT owner_token::text FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2`, org, key,
	).Scan(&owner); err != nil {
		t.Fatalf("read takeover owner: %v", err)
	}
	if owner != claim.owner {
		t.Fatalf("owner after stale clear=%q, want %q", owner, claim.owner)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports
		 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
		 VALUES ($1, $2, 'acme/stale-owner', '', '', 'metricguard', '{}'::jsonb)`,
		reportID, org,
	); err != nil {
		t.Fatalf("insert report: %v", err)
	}
	staleTag, err := pool.Exec(ctx,
		`UPDATE sarif_upload_idempotency
		 SET state = 'completed', report_id = $4, response_status = 201
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $3 AND state = 'processing'`,
		org, key, staleOwner, reportID,
	)
	if err != nil || staleTag.RowsAffected() != 0 {
		t.Fatalf("stale finalize rows=%d err=%v", staleTag.RowsAffected(), err)
	}
	ownerTag, err := pool.Exec(ctx,
		`UPDATE sarif_upload_idempotency
		 SET state = 'completed', report_id = $4, response_status = 201
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $3 AND state = 'processing'`,
		org, key, claim.owner, reportID,
	)
	if err != nil || ownerTag.RowsAffected() != 1 {
		t.Fatalf("current finalize rows=%d err=%v", ownerTag.RowsAffected(), err)
	}
}

func TestUploadIdempotency_PreStorageOwnerDeathKeepsIdentityRetryable(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()
	const org = "org_upload_idem_pre_storage_death"
	const preparedReport = "00000000-0000-0000-0000-000000000908"
	const key = "mgu_gggggggggggggggggggggggggggggggggggggggggggggggggggggggggggggggg"
	const staleOwner = "00000000-0000-0000-0000-000000000909"
	seedCreditsOrgMW(t, pool, org, 0, 0)
	resID := insertReservation(t, pool, org, "completed", time.Now().Add(time.Hour))
	receipt := insertUploadReceipt(t, pool, org, resID)
	ctx := context.Background()
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, owner_token, lease_expires_at, prepared_report_id)
		 VALUES ($1, $2, $3, NOW() - INTERVAL '1 second', $4)`,
		org, key, staleOwner, preparedReport,
	); err != nil {
		t.Fatalf("seed pre-storage owner: %v", err)
	}

	claim, replay, err := acquireUploadIdempotency(ctx, pool, org, key)
	if err != nil || claim == nil || replay != nil {
		t.Fatalf("takeover claim=%#v replay=%#v err=%v", claim, replay, err)
	}
	var linkedReport string
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(prepared_report_id::text, '') FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2`, org, key,
	).Scan(&linkedReport); err != nil {
		t.Fatalf("read takeover row: %v", err)
	}
	if linkedReport != "" {
		t.Fatalf("takeover retained uncommitted report id %q", linkedReport)
	}
	var receiptStatus string
	if err := pool.QueryRow(ctx,
		`SELECT status FROM upload_receipts WHERE id = $1`, receipt,
	).Scan(&receiptStatus); err != nil {
		t.Fatalf("read receipt: %v", err)
	}
	if receiptStatus != "pending" {
		t.Fatalf("pre-storage death changed receipt to %q, want pending", receiptStatus)
	}

	// A stale worker that resumes after takeover must fail the owner fence and
	// roll back its report insert. This is the transaction shape used by the
	// real handler.
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin stale store: %v", err)
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO sarif_reports
		 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
		 VALUES ($1, $2, 'acme/stale-resume', '', '', 'metricguard', '{}'::jsonb)`,
		preparedReport, org,
	); err != nil {
		t.Fatalf("stale insert: %v", err)
	}
	tag, err := tx.Exec(ctx,
		`UPDATE sarif_upload_idempotency
		 SET state = 'stored', report_id = $4
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $3 AND state = 'processing'`,
		org, key, staleOwner, preparedReport,
	)
	if err != nil {
		t.Fatalf("stale owner fence: %v", err)
	}
	if tag.RowsAffected() != 0 {
		t.Fatalf("stale owner fenced rows=%d, want 0", tag.RowsAffected())
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatalf("rollback stale store: %v", err)
	}
	var reports int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM sarif_reports WHERE id = $1`, preparedReport,
	).Scan(&reports); err != nil {
		t.Fatalf("count stale report: %v", err)
	}
	retryable, err := validateUploadReceiptAtGate(ctx, pool, receipt, org)
	if reports != 0 || err != nil || !retryable {
		t.Fatalf("recovery reports=%d receipt_retryable=%v err=%v", reports, retryable, err)
	}
}
