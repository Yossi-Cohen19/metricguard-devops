// Audit batch rank=26 (R934-followup infra-metricguard audit, HIGH).
//
// End-to-end SARIFHandler.Upload coverage: drives the actual httptest path
// (decode → MaxBytesReader → atomic storage/billing → parser → 201) so the
// receipt, supplied-reservation, standalone-metering, and body-cap branches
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
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/parser"
)

type failingUploadParser struct{}

func (failingUploadParser) Parse(
	context.Context, string, string, string, string, []byte,
) (*parser.ParseResult, error) {
	return nil, errors.New("parser detail includes secret-value-that-must-not-leak")
}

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
// reservationID="" mirrors an upload without a supplied scan reservation.
func uploadCtx(orgID, reservationID string, _ bool, tier string) context.Context {
	ctx := context.WithValue(context.Background(), orgIDKey, orgID)
	if reservationID != "" {
		ctx = context.WithValue(ctx, reservationIDKey, reservationID)
	}
	if tier != "" {
		ctx = context.WithValue(ctx, tierKey, tier)
	}
	return ctx
}

// uploadCtxWithReceipt mirrors the receipt path after RequireCreditOrPro has
// validated X-MG-Scan-Receipt and stamped the receipt id onto context.
func uploadCtxWithReceipt(orgID, receiptID, tier string) context.Context {
	ctx := uploadCtx(orgID, "", false, tier)
	if receiptID != "" {
		ctx = context.WithValue(ctx, uploadReceiptIDKey, receiptID)
	}
	return ctx
}

func uploadCtxMetered(orgID string) context.Context {
	ctx := uploadCtx(orgID, "", false, "credits")
	return context.WithValue(ctx, uploadMeteredKey, true)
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

func doIdempotentUpload(
	h *SARIFHandler, ctx context.Context, body []byte, key string,
) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/sarif/upload", bytes.NewReader(body))
	req = req.WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-MG-Idempotency-Key", key)
	rr := httptest.NewRecorder()
	h.Upload(rr, req)
	return rr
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

func latestReportParseState(t *testing.T, pool *pgxpool.Pool, orgID string) string {
	t.Helper()
	var state string
	if err := pool.QueryRow(context.Background(),
		`SELECT parse_state FROM sarif_reports WHERE org_id = $1 ORDER BY created_at DESC LIMIT 1`,
		orgID,
	).Scan(&state); err != nil {
		t.Fatalf("read report parse state: %v", err)
	}
	return state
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
// This proves a supplied reservation is claimed and deducted in the same
// transaction as the durable report insert.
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

func TestSarifUpload_StandaloneMetersAtomicallyAtStorage(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_standalone_atomic"
	seedResvWallet(t, pool, org, 2, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	body := uploadRequestBody(t, "acme/standalone", minimalValidSARIFReport(), 0)
	rr := doUpload(h, uploadCtxMetered(org), body)
	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 1 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 1/0", c, r)
	}
	var completed int
	if err := pool.QueryRow(context.Background(),
		`SELECT count(*) FROM scan_reservations
		 WHERE org_id = $1 AND status = 'completed'`, org,
	).Scan(&completed); err != nil {
		t.Fatalf("count completed reservation: %v", err)
	}
	if completed != 1 || sarifReportCount(t, pool, org) != 1 {
		t.Fatalf("completed reservations=%d reports=%d, want 1/1",
			completed, sarifReportCount(t, pool, org))
	}
}

func TestSarifUpload_StandalonePreStorageFailureDoesNotCharge(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_standalone_pre_storage"
	seedResvWallet(t, pool, org, 2, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	h := newUploadHandler(t, pool)

	rr := doUpload(h, uploadCtxMetered(org), []byte("not-json"))
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s, want 400", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 2 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 2/0", c, r)
	}
	if sarifReportCount(t, pool, org) != 0 {
		t.Fatal("pre-storage failure stored a report")
	}
}

// A previously consumed reservation is never accepted as a fresh upload
// identity and never falls back to standalone metering.
func TestSarifUpload_ConsumedReservationRejectedWithoutSecondCharge(t *testing.T) {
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

	if rr.Code != http.StatusConflict {
		t.Fatalf("status=%d body=%s, want 409", rr.Code, rr.Body.String())
	}
	if c, r := walletOf(t, pool, org); c != 4 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 4/0 (no double-deduct)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "completed" {
		t.Fatalf("reservation status=%q, want completed (gate already claimed)", s)
	}
}

// Validation and malformed-body handling cannot mutate a reservation that was
// already consumed by another request.
func TestSarifUpload_PreStorageFailureDoesNotMutateConsumedReservation(t *testing.T) {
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
	if c, r := walletOf(t, pool, org); c != 4 || r != 0 {
		t.Fatalf("wallet=%d/%d, want 4/0 (validation/storage made no mutation)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "completed" {
		t.Fatalf("reservation status=%q, want completed", s)
	}
	if n := waitForScanError(t, pool, org, "decode"); n != 1 {
		t.Fatalf("scan_errors[decode] rows=%d, want 1", n)
	}
}

func TestSarifUpload_PreStorageFailureLeavesReceiptPendingForRetry(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_receipt_restore"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "completed")
	receipt := newUploadReceiptRow(t, pool, org, resID, "pending")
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

	// The same pending receipt is consumed atomically with report storage.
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

func TestSarifUpload_ReceiptStorageAndIdempotencyAreOneTransaction(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_receipt_atomic"
	const key = "mgu_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
	const owner = "00000000-0000-0000-0000-000000000906"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "completed")
	receipt := newUploadReceiptRow(t, pool, org, resID, "pending")
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, owner_token, lease_expires_at)
		 VALUES ($1, $2, $3, NOW() + INTERVAL '30 seconds')`,
		org, key, owner,
	); err != nil {
		t.Fatalf("seed idempotency: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`DELETE FROM sarif_upload_idempotency WHERE org_id = $1`, org)
	})
	h := newUploadHandler(t, pool)
	ctx := uploadCtxWithReceipt(org, receipt, "credits")
	ctx = context.WithValue(ctx, uploadIdempotencyOwnerKey, owner)
	body := uploadRequestBody(t, "acme/receipt-atomic", minimalValidSARIFReport(), 0)
	rr := doIdempotentUpload(h, ctx, body, key)
	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201", rr.Code, rr.Body.String())
	}
	status, redeemedAtNull := uploadReceiptStateOf(t, pool, receipt)
	if status != "redeemed" || redeemedAtNull {
		t.Fatalf("receipt state=%q redeemed_at_null=%v, want redeemed/false", status, redeemedAtNull)
	}
	var idemState, reportID string
	if err := pool.QueryRow(context.Background(),
		`SELECT state, report_id::text FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2`, org, key,
	).Scan(&idemState, &reportID); err != nil {
		t.Fatalf("read idempotency: %v", err)
	}
	if idemState != "completed" || reportID == "" || sarifReportCount(t, pool, org) != 1 {
		t.Fatalf("state=%q report_id=%q reports=%d", idemState, reportID, sarifReportCount(t, pool, org))
	}
}

func TestSarifUpload_ParserFailureIsPartialSuccessWithoutSecretLeak(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_parser_partial"
	seedResvWallet(t, pool, org, 0, 0)
	clearScanErrors(t, pool, org)
	clearSarifReports(t, pool, org)
	resID := newResvRow(t, pool, org, "completed")
	receipt := newUploadReceiptRow(t, pool, org, resID, "pending")
	h := newUploadHandler(t, pool)
	h.parser = failingUploadParser{}

	body := uploadRequestBody(t, "acme/parser-partial", minimalValidSARIFReport(), 0)
	rr := doUpload(h, uploadCtxWithReceipt(org, receipt, "credits"), body)
	if rr.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s, want 201 partial success", rr.Code, rr.Body.String())
	}
	if !strings.Contains(rr.Body.String(), "finding extraction was incomplete") {
		t.Fatalf("safe partial-success message missing: %s", rr.Body.String())
	}
	if strings.Contains(rr.Body.String(), "secret-value-that-must-not-leak") {
		t.Fatalf("raw parser detail leaked: %s", rr.Body.String())
	}
	status, _ := uploadReceiptStateOf(t, pool, receipt)
	if status != "redeemed" || sarifReportCount(t, pool, org) != 1 {
		t.Fatalf("receipt=%q reports=%d, want redeemed/1",
			status, sarifReportCount(t, pool, org))
	}
	if state := latestReportParseState(t, pool, org); state != "needs_attention" {
		t.Fatalf("parse_state=%q, want needs_attention", state)
	}
}

func TestSarifUpload_IdempotencyRowCascadesWithRetainedReport(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_sarif_upload_retention_cascade"
	const reportID = "00000000-0000-0000-0000-000000000907"
	const key = "mgu_ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
	seedResvWallet(t, pool, org, 0, 0)
	clearSarifReports(t, pool, org)
	ctx := context.Background()
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports
		 (id, org_id, repository, commit_sha, branch, tool_name, raw_report)
		 VALUES ($1, $2, 'acme/retention', '', '', 'metricguard', '{}'::jsonb)`,
		reportID, org,
	); err != nil {
		t.Fatalf("insert report: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, state, report_id, response_status)
		 VALUES ($1, $2, 'completed', $3, 201)`,
		org, key, reportID,
	); err != nil {
		t.Fatalf("insert idempotency: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, reportID); err != nil {
		t.Fatalf("retention delete report: %v", err)
	}
	var rows int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2`, org, key,
	).Scan(&rows); err != nil {
		t.Fatalf("count idempotency after retention: %v", err)
	}
	if rows != 0 {
		t.Fatalf("idempotency rows after report retention delete=%d, want 0", rows)
	}
}

// A malformed upload never reaches the atomic claim, so a supplied scan
// reservation remains pending and retryable.
func TestSarifUpload_SuppliedReservationPreStorageFailureLeavesRetryable(t *testing.T) {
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
	if c, r := walletOf(t, pool, org); c != 5 || r != 1 {
		t.Fatalf("wallet=%d/%d, want 5/1 (retryable hold untouched)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "pending" {
		t.Fatalf("reservation status=%q, want pending", s)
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
	if c, r := walletOf(t, pool, org); c != 5 || r != 1 {
		t.Fatalf("wallet=%d/%d, want 5/1 (junk upload leaves retryable hold)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "pending" {
		t.Fatalf("reservation status=%q, want pending", s)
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
	if c, r := walletOf(t, pool, org); c != 5 || r != 1 {
		t.Fatalf("wallet=%d/%d, want 5/1 (unsupported media type leaves hold)", c, r)
	}
	if s := resvStatusOf(t, pool, resID); s != "pending" {
		t.Fatalf("reservation status=%q, want pending", s)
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
	if state := latestReportParseState(t, pool, org); state != "clean" {
		t.Fatalf("parse_state=%q, want clean", state)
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
