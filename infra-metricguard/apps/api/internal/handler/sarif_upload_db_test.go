// Audit batch rank=26 (R934-followup infra-metricguard audit, HIGH).
//
// End-to-end SARIFHandler.Upload coverage: drives the actual httptest path
// (decode → MaxBytesReader → scoped INSERT → reservation lifecycle → parser →
// 201) so the metered / billedAtGate / refund / release / body-cap branches
// all run together. The dedicated reservation unit tests
// (sarif_reservation_db_test.go) cover the three tx helpers in isolation;
// these tests cover the integration between the deferred-cleanup logic and
// the request lifecycle.
//
// Skipped unless MG_TEST_DB_DSN points at a migrated PostgreSQL — same gating
// pattern as secrets_db_test.go (b1TestPool) + sarif_reservation_db_test.go.

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/parser"
)

// newUploadHandler builds a SARIFHandler whose db + scoped + parser all share
// the master pool. The integration-config tables stay empty for these tests,
// so the Slack/Jira fanout goroutines never fire and the nil-safe crypto path
// (no integration_configs row → early-return before decodeConfig) holds.
func newUploadHandler(t *testing.T, pool *pgxpool.Pool) *SARIFHandler {
	t.Helper()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	notifier := integration.NewNotifier(
		integration.NewJiraClient("", "", "", ""),
		integration.NewSlackClient(""),
		log,
	)
	return &SARIFHandler{
		db:       pool,
		scoped:   pool,
		log:      log,
		notifier: notifier,
		parser:   parser.NewSARIFParser(pool, log),
		cr:       nil,
	}
}

// minimalValidSARIFReport is a 2.1.0-shaped SARIF doc with zero results.
// The parser walks 0 runs/results and returns ParseResult{} → the upload
// completes with FindingsInserted=0 + 201 OK. This is what every "happy"
// case posts as the `report` field.
func minimalValidSARIFReport() map[string]any {
	return map[string]any{
		"runs": []any{
			map[string]any{
				"tool": map[string]any{
					"driver": map[string]any{
						"name":    "metricguard",
						"version": "1.0.0-test",
					},
				},
				"results": []any{},
			},
		},
	}
}

// uploadRequestBody returns the JSON bytes for a SARIF upload request with
// optional padding bytes (used to exercise the 10/50 MiB body caps). The
// `_pad` field is unknown to SARIFUploadRequest and is silently ignored by
// json.NewDecoder, so it only affects byte length.
func uploadRequestBody(t *testing.T, repo string, report any, padBytes int) []byte {
	t.Helper()
	body := map[string]any{
		"repository": repo,
		"commit_sha": "deadbeef",
		"branch":     "main",
		"tool_name":  "metricguard",
		"report":     report,
	}
	if padBytes > 0 {
		body["_pad"] = string(bytes.Repeat([]byte("x"), padBytes))
	}
	out, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal upload body: %v", err)
	}
	return out
}

// uploadCtx threads the org / reservation / tier values that the production
// middleware chain stamps onto r.Context() before SARIFHandler.Upload runs.
// reservationID="" mirrors a non-CLI upload; billed=true mirrors the
// gate-already-deducted (INFRA-001 race-safe) path.
func uploadCtx(orgID, reservationID string, billed bool, tier string) context.Context {
	ctx := context.WithValue(context.Background(), orgIDKey, orgID)
	if reservationID != "" {
		ctx = context.WithValue(ctx, reservationIDKey, reservationID)
	}
	if billed {
		ctx = context.WithValue(ctx, reservationBilledKey, true)
	}
	if tier != "" {
		ctx = context.WithValue(ctx, tierKey, tier)
	}
	return ctx
}

// uploadCtxWithReceipt mirrors the receipt path after RequireCreditOrPro has
// already redeemed X-MG-Scan-Receipt and stamped the receipt id onto context.
func uploadCtxWithReceipt(orgID, receiptID, tier string) context.Context {
	ctx := uploadCtx(orgID, "", false, tier)
	if receiptID != "" {
		ctx = context.WithValue(ctx, uploadReceiptIDKey, receiptID)
	}
	return ctx
}

// doUpload runs SARIFHandler.Upload synchronously against an httptest
// recorder using ctx as r.Context(). Any goroutines spawned by Upload
// (recordScanError, Slack/Jira fanout) are NOT awaited here — see
// waitForScanError for that.
func doUploadWithContentType(h *SARIFHandler, ctx context.Context, body []byte, contentType string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", bytes.NewReader(body))
	req = req.WithContext(ctx)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rr := httptest.NewRecorder()
	h.Upload(rr, req)
	return rr
}

func doUpload(h *SARIFHandler, ctx context.Context, body []byte) *httptest.ResponseRecorder {
	return doUploadWithContentType(h, ctx, body, "application/json")
}

// waitForScanError polls scan_errors for up to ~2s waiting for the async
// recordScanError goroutine to land its row. Returns the row count after
// the wait window.
func waitForScanError(t *testing.T, pool *pgxpool.Pool, orgID, errorType string) int {
	t.Helper()
	ctx := context.Background()
	deadline := time.Now().Add(2 * time.Second)
	var n int
	for time.Now().Before(deadline) {
		if err := pool.QueryRow(ctx,
			`SELECT count(*) FROM scan_errors WHERE org_id = $1 AND error_type = $2`,
			orgID, errorType,
		).Scan(&n); err == nil && n > 0 {
			return n
		}
		time.Sleep(25 * time.Millisecond)
	}
	return n
}

// clearScanErrors removes any rows the prior subtest may have left behind so
// each test's scan_errors assertions are self-contained.
func clearScanErrors(t *testing.T, pool *pgxpool.Pool, orgID string) {
	t.Helper()
	_, _ = pool.Exec(context.Background(),
		`DELETE FROM scan_errors WHERE org_id = $1`, orgID)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`DELETE FROM scan_errors WHERE org_id = $1`, orgID)
	})
}

// clearSarifReports cleans up sarif_reports rows the handler inserts on
// the happy-path branches. findings rows are FK'd to sarif_reports and the
// minimal SARIF parses to zero findings, so deleting parents is enough.
func clearSarifReports(t *testing.T, pool *pgxpool.Pool, orgID string) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE org_id = $1`, orgID)
	_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, orgID)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE org_id = $1`, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, orgID)
	})
}

func sarifReportCount(t *testing.T, pool *pgxpool.Pool, orgID string) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sarif_reports WHERE org_id = $1`, orgID,
	).Scan(&n); err != nil {
		t.Fatalf("count sarif_reports: %v", err)
	}
	return n
}

func deeplyNestedReport(depth int) any {
	var node any = map[string]any{"leaf": "x"}
	for i := 0; i < depth; i++ {
		node = map[string]any{"child": node}
	}
	return node
}

func newUploadReceiptRow(t *testing.T, pool *pgxpool.Pool, org, reservationID, status string) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(),
		`INSERT INTO upload_receipts (org_id, reservation_id, status, redeemed_at)
		 VALUES ($1, $2, $3, CASE WHEN $3::text = 'redeemed' THEN NOW() ELSE NULL END)
		 RETURNING id`,
		org, reservationID, status,
	).Scan(&id); err != nil {
		t.Fatalf("insert upload receipt: %v", err)
	}
	return id
}

func uploadReceiptStateOf(t *testing.T, pool *pgxpool.Pool, id string) (status string, redeemedAtNull bool) {
	t.Helper()
	if err := pool.QueryRow(context.Background(),
		`SELECT status, redeemed_at IS NULL FROM upload_receipts WHERE id = $1`, id,
	).Scan(&status, &redeemedAtNull); err != nil {
		t.Fatalf("read upload receipt: %v", err)
	}
	return status, redeemedAtNull
}

// (1) Metered happy path — credits=5/reserved=1 + valid SARIF →
// 201, credits=4, reserved=0, reservation 'completed'.
//
// This proves the metered (no-header) reservation lifecycle: the gate didn't
// pre-deduct, so SARIFHandler.Upload's completeReservation runs after a
// durable insert. Mirrors the live PaymentRequired-free CLI path used by
// pay-as-you-go customers without the `--reservation-id` header.
func TestSarifUpload_MeteredHappyPath(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_metered"
	seedResvWallet(t, pool, org, 5, 1)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "pending")
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/foo", minimalValidSARIFReport(), 0)
	rr := doUpload(h, uploadCtx(org, resID, false, "credits"), body)

	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 4 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 4/0 (one credit billed, hold released)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "completed" {
		t.Fatalf("reservation status=%q, want completed", s)
	}
}

// (2) billedAtGate happy path — credits=4 + billedKey=true + valid SARIF
// → 201, credits stay at 4 (NO double-deduct), reservation stays 'completed'.
//
// Proves the INFRA-001 race-safe path: the middleware atomically claimed +
// deducted at the gate (so credits=4 is already-post-deduction, reservation
// already 'completed'), so SARIFHandler.Upload must NOT call
// completeReservation again. Without the billedAtGate guard the wallet
// would dip to 3 here.
func TestSarifUpload_BilledAtGateHappyPath(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_gate_happy"
	seedResvWallet(t, pool, org, 4, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "completed")
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/foo", minimalValidSARIFReport(), 0)
	rr := doUpload(h, uploadCtx(org, resID, true, "credits"), body)

	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 4 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 4/0 (no double-deduct)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "completed" {
		t.Fatalf("reservation status=%q, want completed (gate already claimed)", s)
	}
}

// (3) billedAtGate pre-storage failure — malformed body + billedKey=true
// → 400, credits refunded +1 (4→5), reservation 'expired'.
//
// Proves the gate-spent-credit refund path: when the gate already deducted
// but the upload fails before sarif_reports is durably written, the deferred
// cleanup must REFUND (credits+=1, reservation→expired), not release (which
// only frees a hold the gate path never took). A regression here turns
// every malformed CLI upload into a stranded credit.
func TestSarifUpload_BilledAtGatePreStorageFailureRefunds(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_gate_fail"
	seedResvWallet(t, pool, org, 4, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "completed")
	h := newUploadHandler(t, pool)

	rr := doUpload(h, uploadCtx(org, resID, true, "credits"), []byte("not-json"))

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s, want 400", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 5 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 5/0 (gate credit refunded)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "expired" {
		t.Fatalf("reservation status=%q, want expired", s)
	}
	if n := waitForScanError(t, pool, org, "decode"); n != 1 {
		t.Fatalf("scan_errors[decode] rows=%d, want 1", n)
	}
}

func TestSarifUpload_RestoresReceiptOnPreStorageFailureAndRetryFree(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_receipt_restore"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "completed")
	receipt := newUploadReceiptRow(t, pool, org, resID, "redeemed")
	h := newUploadHandler(t, pool)

	rr := doUpload(h, uploadCtxWithReceipt(org, receipt, "credits"), []byte("not-json"))

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s, want 400", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 0 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 0/0 (receipt path must not meter)", c, r)
	}
	status, redeemedAtNull := uploadReceiptStateOf(t, pool, receipt)
	if status != "pending" || !redeemedAtNull {
		t.Fatalf("receipt state=%q redeemed_at_null=%v, want pending/true", status, redeemedAtNull)
	}
	if n := waitForScanError(t, pool, org, "decode"); n != 1 {
		t.Fatalf("scan_errors[decode] rows=%d, want 1", n)
	}

	// Simulate the retry passing through RequireCreditOrPro again: the restored
	// receipt is redeemable, the handler stores the report, and no reservation
	// or wallet mutation is needed for the already-paid scan.
	if _, err := pool.Exec(context.Background(),
		`UPDATE upload_receipts
		 SET status = 'redeemed', redeemed_at = NOW()
		 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
		receipt, org,
	); err != nil {
		t.Fatalf("redeem restored receipt for retry: %v", err)
	}

	body := uploadRequestBody(t, "acme/foo", minimalValidSARIFReport(), 0)
	rr = doUpload(h, uploadCtxWithReceipt(org, receipt, "credits"), body)

	if rr.Code != http.StatusCreated {
		t.Fatalf("retry status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 0 || r != 0 {
		t.Fatalf("retry wallet=%d/%d, want 0/0 (free already-paid upload)", c, r)
	}
	status, redeemedAtNull = uploadReceiptStateOf(t, pool, receipt)
	if status != "redeemed" || redeemedAtNull {
		t.Fatalf("retry receipt state=%q redeemed_at_null=%v, want redeemed/false", status, redeemedAtNull)
	}
}

// (4) Metered pre-storage failure — malformed body, no billed
// → 400, reserved floored to 0, reservation 'expired'.
//
// Mirrors the no-header CLI flow when SARIF decode fails: the gate placed
// a hold (reserved=1) but did not bill, so the deferred cleanup must
// release the hold (reserved → 0) without touching the spendable credits
// balance. A regression that double-paths into refund would CREDIT the
// caller a free credit they never paid for.
func TestSarifUpload_MeteredPreStorageFailureReleases(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_metered_fail"
	seedResvWallet(t, pool, org, 5, 1)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "pending")
	h := newUploadHandler(t, pool)

	rr := doUpload(h, uploadCtx(org, resID, false, "credits"), []byte("not-json"))

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s, want 400", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 5 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 5/0 (hold released, credits untouched)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "expired" {
		t.Fatalf("reservation status=%q, want expired", s)
	}
	if n := waitForScanError(t, pool, org, "decode"); n != 1 {
		t.Fatalf("scan_errors[decode] rows=%d, want 1", n)
	}
}

func TestSarifUpload_UnrecognizedFormatRejectedBeforeStoreAndReleases(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_unrecognized_format"
	seedResvWallet(t, pool, org, 5, 1)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "pending")
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/junk", map[string]any{
		"a": "lol",
		"b": []any{"ref_1", "ref_2"},
	}, 0)
	rr := doUpload(h, uploadCtx(org, resID, false, "credits"), body)

	if rr.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status=%d body=%s, want 422", rr.Code, rr.Body.String())
	}
	if got := sarifReportCount(t, pool, org); got != 0 {
		t.Fatalf("sarif_reports rows=%d, want 0", got)
	}
	if c, r := walletOf(t, pool, org); c != 5 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 5/0 (junk upload hold released)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "expired" {
		t.Fatalf("reservation status=%q, want expired", s)
	}
	if n := waitForScanError(t, pool, org, "parse"); n != 1 {
		t.Fatalf("scan_errors[parse] rows=%d, want 1", n)
	}
}

func TestSarifUpload_WrongContentTypeRejectedBeforeStoreAndReleases(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_wrong_content_type"
	seedResvWallet(t, pool, org, 5, 1)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "pending")
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/foo", minimalValidSARIFReport(), 0)
	rr := doUploadWithContentType(h, uploadCtx(org, resID, false, "credits"), body, "text/plain")

	if rr.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("status=%d body=%s, want 415", rr.Code, rr.Body.String())
	}
	if got := sarifReportCount(t, pool, org); got != 0 {
		t.Fatalf("sarif_reports rows=%d, want 0", got)
	}
	if c, r := walletOf(t, pool, org); c != 5 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 5/0 (unsupported media type hold released)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "expired" {
		t.Fatalf("reservation status=%q, want expired", s)
	}
	if n := waitForScanError(t, pool, org, "other"); n != 1 {
		t.Fatalf("scan_errors[other] rows=%d, want 1", n)
	}
}

func TestSarifUpload_OverDepthRejectedBeforeStore(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_over_depth"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/deep", deeplyNestedReport(maxSARIFUploadJSONDepth+8), 0)
	rr := doUpload(h, uploadCtx(org, "", false, "enterprise"), body)

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s, want 400", rr.Code, rr.Body.String())
	}
	if got := sarifReportCount(t, pool, org); got != 0 {
		t.Fatalf("sarif_reports rows=%d, want 0", got)
	}
	if n := waitForScanError(t, pool, org, "decode"); n != 1 {
		t.Fatalf("scan_errors[decode] rows=%d, want 1", n)
	}
}

func TestSarifUpload_EmptyNativeReportAccepted(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_empty_native"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/empty-native", map[string]any{
		"engine_name": "metricguard",
		"findings":    []any{},
	}, 0)
	rr := doUpload(h, uploadCtx(org, "", false, "enterprise"), body)

	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	if got := sarifReportCount(t, pool, org); got != 1 {
		t.Fatalf("sarif_reports rows=%d, want 1", got)
	}
}

func TestSarifUpload_SARIFMediaTypeAccepted(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_sarif_media_type"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/foo", minimalValidSARIFReport(), 0)
	rr := doUploadWithContentType(
		h,
		uploadCtx(org, "", false, "enterprise"),
		body,
		"application/sarif+json; charset=utf-8",
	)

	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	if got := sarifReportCount(t, pool, org); got != 1 {
		t.Fatalf("sarif_reports rows=%d, want 1", got)
	}
}

func TestSarifUpload_P6LaneDAbuseMatrix(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	oversized := bytes.Repeat([]byte("x"), 11*1024*1024)
	oversizedBody := []byte(`{"repository":"metricguard-smoke/p6-oversized","report":"` +
		string(oversized) + `"}`)
	malformedBody := []byte(`{"repository":"metricguard-smoke/p6-malformed","report":`)
	laughsBody := uploadRequestBody(t, "metricguard-smoke/p6-billion-laughs-shaped", map[string]any{
		"a": string(bytes.Repeat([]byte("lol"), 1024)),
		"b": []any{"ref_0", "ref_1", "ref_2"},
	}, 0)
	realBody := uploadRequestBody(t, "metricguard-smoke/p6-real", minimalValidSARIFReport(), 0)

	for _, tc := range []struct {
		label       string
		body        []byte
		contentType string
		tier        string
		want        int
		wantStored  int
	}{
		{"oversized_credits_11MiB", oversizedBody, "application/json", "credits", http.StatusBadRequest, 0},
		{"malformed_truncated_json", malformedBody, "application/json", "enterprise", http.StatusBadRequest, 0},
		{
			"deeply_nested_json",
			uploadRequestBody(t, "metricguard-smoke/p6-deep", deeplyNestedReport(maxSARIFUploadJSONDepth+8), 0),
			"application/json",
			"enterprise",
			http.StatusBadRequest,
			0,
		},
		{"billion_laughs_shaped_json", laughsBody, "application/json", "enterprise", http.StatusUnprocessableEntity, 0},
		{
			"slow_loris_shaped_truncated_json",
			[]byte(`{"repository":"metricguard-smoke/p6-slow","report":`),
			"application/json",
			"enterprise",
			http.StatusBadRequest,
			0,
		},
		{"wrong_content_type_valid_json", realBody, "text/plain", "enterprise", http.StatusUnsupportedMediaType, 0},
		{"real_upload_minimal_sarif", realBody, "application/json", "enterprise", http.StatusCreated, 1},
	} {
		t.Run(tc.label, func(t *testing.T) {
			org := "org_sarif_upload_p6_lane_d_" + tc.label
			seedResvWallet(t, pool, org, 0, 0)
			clearScanErrors(t, pool, org)
			clearSarifReports(t, pool, org)
			h := newUploadHandler(t, pool)

			rr := doUploadWithContentType(h, uploadCtx(org, "", false, tc.tier), tc.body, tc.contentType)

			if rr.Code != tc.want {
				t.Fatalf("status=%d body=%s, want %d", rr.Code, rr.Body.String(), tc.want)
			}
			if got := sarifReportCount(t, pool, org); got != tc.wantStored {
				t.Fatalf("sarif_reports rows=%d, want %d", got, tc.wantStored)
			}
		})
	}
}

// (5) Free-tier (credits) body cap — body >10 MiB with tier='credits'
// → 400 payload_too_large + scan_errors row.
//
// The credits tier shares the free-tier 10 MiB MaxBytesReader cap with
// unauthenticated/free callers. Verifies the cap is enforced before any
// reservation lifecycle work runs — the request never reaches storage so
// no reservation is needed in context here.
func TestSarifUpload_FreeTierBodyCap(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_freetier_cap"
	// Seed the org row only so the FK on scan_errors.org_id resolves;
	// no reservation is needed because Upload exits before the deferred
	// cleanup ever has work to do.
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	// 10 MiB cap + a hair: MaxBytesReader trips and the decoder returns
	// "http: request body too large", which the handler maps to the
	// payload_too_large scan_errors row.
	oversized := bytes.Repeat([]byte("x"), (10<<20)+1024)
	rr := doUpload(h, uploadCtx(org, "", false, "credits"), oversized)

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s, want 400", rr.Code, rr.Body.String())
	}
	if n := waitForScanError(t, pool, org, "payload_too_large"); n != 1 {
		t.Fatalf("scan_errors[payload_too_large] rows=%d, want 1", n)
	}
}

// (6) Enterprise body cap — body ~11 MiB with tier='enterprise' + valid
// SARIF (no reservation) → 201.
//
// Pins the G1-01 fix (handler/middleware shared tierKey): without it the
// Enterprise upload silently fell back to the free-tier 10 MiB cap and 11
// MiB uploads got rejected. A regression here means the 50 MiB Enterprise
// cap quietly stops applying again.
func TestSarifUpload_EnterpriseBodyCap(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_enterprise_cap"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	// ~11 MiB valid SARIF: the wrapper carries the required repository /
	// report fields and ~11 MiB of _pad. json.NewDecoder ignores unknown
	// fields by default, so _pad only inflates raw body length.
	body := uploadRequestBody(t, "acme/foo", minimalValidSARIFReport(), 11<<20)
	rr := doUpload(h, uploadCtx(org, "", false, "enterprise"), body)

	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201 (Enterprise 50MiB cap)", rr.Code, rr.Body.String())
	}
}
