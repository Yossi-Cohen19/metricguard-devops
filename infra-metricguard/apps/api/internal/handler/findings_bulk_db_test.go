package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// Audit batch rank=25 — BulkUpdate end-to-end coverage with cross-tenant
// and audit-trail regression pins.
//
// Pins:
//   - findings.go L659 cross-tenant guard: WHERE org_id = $3 AND id = ANY($4)
//     so a request authed as orgA cannot flip a row owned by orgB by sending
//     the orgB id in the array.
//   - audit batch rank=8 (commit b020daf43): Reason='' must preserve any
//     prior suppression_reason via COALESCE(NULLIF($2, ''), suppression_reason);
//     a non-empty Reason overrides.
//   - resolved_at is set when status='resolved' and cleared when status='open'.
//   - 400 surface: empty IDs, > 1000 IDs, invalid status.
//
// Skipped unless MG_TEST_DB_DSN is set.

func seedFindingForBulk(t *testing.T, pool *pgxpool.Pool, org, repo, reason string) string {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org %s: %v", org, err)
	}
	reportID := uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, org, repo,
	); err != nil {
		t.Fatalf("seed sarif_report: %v", err)
	}
	findingID := uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO findings (id, report_id, org_id, rule_id, severity, message, repository,
		                       file_path, estimated_monthly_cost, status, suppression_reason)
		 VALUES ($1, $2, $3, 'MG-GO-SSA-PARAM', 'high', 'seeded', $4, 'svc/h.go', 100, 'open', $5)`,
		findingID, reportID, org, repo, reason,
	); err != nil {
		t.Fatalf("seed finding: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE id = $1`, findingID)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, reportID)
	})
	return findingID
}

func seedFindingsForBulk(t *testing.T, pool *pgxpool.Pool, org, repo string, count int) []string {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org %s: %v", org, err)
	}
	reportID := uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, org, repo,
	); err != nil {
		t.Fatalf("seed sarif_report: %v", err)
	}
	ids := make([]string, 0, count)
	for i := 0; i < count; i++ {
		findingID := uuid.NewString()
		if _, err := pool.Exec(ctx,
			`INSERT INTO findings (id, report_id, org_id, rule_id, severity, message, repository,
			                       file_path, estimated_monthly_cost, status, suppression_reason)
			 VALUES ($1, $2, $3, 'MG-GO-SSA-PARAM', 'high', 'seeded', $4, 'svc/h.go', 100, 'open', '')`,
			findingID, reportID, org, repo,
		); err != nil {
			t.Fatalf("seed finding %d: %v", i, err)
		}
		ids = append(ids, findingID)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, reportID)
	})
	return ids
}

func patchBulk(t *testing.T, h *FindingsHandler, org string, body model.BulkUpdateRequest) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/findings/bulk", bytes.NewReader(raw))
	if org != "" {
		req = req.WithContext(context.WithValue(context.Background(), orgIDKey, org))
	}
	rec := httptest.NewRecorder()
	h.BulkUpdate(rec, req)
	return rec
}

func readFindingStatus(t *testing.T, pool *pgxpool.Pool, id string) (status, reason string, hasResolvedAt bool) {
	t.Helper()
	var resolved *string
	if err := pool.QueryRow(context.Background(),
		`SELECT status, COALESCE(suppression_reason, ''), resolved_at::text FROM findings WHERE id = $1`,
		id,
	).Scan(&status, &reason, &resolved); err != nil {
		t.Fatalf("read finding %s: %v", id, err)
	}
	return status, reason, resolved != nil
}

func TestFindingsBulk_CrossTenantOnlyFlipsCallerRow(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	orgA := "org_bulk_xtenant_a_" + uuid.NewString()[:8]
	orgB := "org_bulk_xtenant_b_" + uuid.NewString()[:8]
	idA := seedFindingForBulk(t, pool, orgA, "acme/payments", "")
	idB := seedFindingForBulk(t, pool, orgB, "acme/payments", "")

	rec := patchBulk(t, h, orgA, model.BulkUpdateRequest{
		FindingIDs: []string{idA, idB},
		Status:     "resolved",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status: %d (body: %s)", rec.Code, rec.Body.String())
	}

	statusA, _, _ := readFindingStatus(t, pool, idA)
	statusB, _, _ := readFindingStatus(t, pool, idB)
	if statusA != "resolved" {
		t.Fatalf("orgA finding: got status %q want resolved", statusA)
	}
	if statusB != "open" {
		t.Fatalf("orgB finding flipped by orgA caller (cross-tenant leak): got %q want open", statusB)
	}

	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgA)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgB)
	})
}

func TestFindingsBulk_Updates229IDs(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	org := "org_bulk_229_" + uuid.NewString()[:8]
	ids := seedFindingsForBulk(t, pool, org, "acme/payments", 229)
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	rec := patchBulk(t, h, org, model.BulkUpdateRequest{
		FindingIDs: ids,
		Status:     "resolved",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("229 ids: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	var got struct {
		Updated int64  `json:"updated"`
		Status  string `json:"status"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if got.Updated != 229 || got.Status != "resolved" {
		t.Fatalf("response = %+v, want updated=229 status=resolved", got)
	}
	var resolved int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM findings WHERE org_id=$1 AND id = ANY($2) AND status='resolved'`,
		org, ids,
	).Scan(&resolved); err != nil {
		t.Fatalf("count resolved: %v", err)
	}
	if resolved != 229 {
		t.Fatalf("resolved rows = %d, want 229", resolved)
	}
}

func TestFindingsBulk_ExactMaxIDsAccepted(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	const org = "org_bulk_exact_max_ids"
	if _, err := pool.Exec(context.Background(), `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	ids := make([]string, 1000)
	for i := range ids {
		ids[i] = uuid.NewString()
	}
	rec := patchBulk(t, h, org, model.BulkUpdateRequest{FindingIDs: ids, Status: "open"})
	if rec.Code != http.StatusOK {
		t.Fatalf("1000 ids: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
}

func TestFindingsBulk_TooManyIDsReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	const org = "org_bulk_max_ids"
	if _, err := pool.Exec(context.Background(), `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	ids := make([]string, 1001)
	for i := range ids {
		ids[i] = uuid.NewString()
	}
	rec := patchBulk(t, h, org, model.BulkUpdateRequest{FindingIDs: ids, Status: "open"})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("1001 ids: got %d want 400", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "max 1000") {
		t.Fatalf("expected 'max 1000' in body, got: %s", rec.Body.String())
	}
}

func TestFindingsBulk_InvalidStatusReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	rec := patchBulk(t, h, "org_bulk_bad_status", model.BulkUpdateRequest{
		FindingIDs: []string{uuid.NewString()},
		Status:     "invalid",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid status: %d %s", rec.Code, rec.Body.String())
	}
}

func TestFindingsBulk_EmptyIDsReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	rec := patchBulk(t, h, "org_bulk_empty", model.BulkUpdateRequest{
		FindingIDs: []string{},
		Status:     "resolved",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty ids: %d %s", rec.Code, rec.Body.String())
	}
}

func TestFindingsBulk_ResolvedSetsResolvedAt_OpenClearsIt(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	const org = "org_bulk_resolved_at"
	id := seedFindingForBulk(t, pool, org, "acme/payments", "")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	if rec := patchBulk(t, h, org, model.BulkUpdateRequest{
		FindingIDs: []string{id}, Status: "resolved",
	}); rec.Code != http.StatusOK {
		t.Fatalf("resolved patch: %d %s", rec.Code, rec.Body.String())
	}
	if _, _, ok := readFindingStatus(t, pool, id); !ok {
		t.Fatalf("resolved_at not set after status=resolved")
	}

	if rec := patchBulk(t, h, org, model.BulkUpdateRequest{
		FindingIDs: []string{id}, Status: "open",
	}); rec.Code != http.StatusOK {
		t.Fatalf("open patch: %d %s", rec.Code, rec.Body.String())
	}
	if _, _, ok := readFindingStatus(t, pool, id); ok {
		t.Fatalf("resolved_at not cleared after status=open")
	}
}

// Pin for audit batch rank=8 (commit b020daf43). Status-only bulk action
// (Reason=”) must preserve the prior suppression_reason rather than
// blanking it. A subsequent non-empty Reason overrides.
func TestFindingsBulk_EmptyReasonPreservesPriorReason(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := NewFindingsHandler(pool, quietLogger(), nil)
	const org = "org_bulk_reason_preserve"
	id := seedFindingForBulk(t, pool, org, "acme/payments", "triage-A")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	// Status-only bulk action with Reason="" — prior 'triage-A' must survive.
	if rec := patchBulk(t, h, org, model.BulkUpdateRequest{
		FindingIDs: []string{id}, Status: "suppressed",
	}); rec.Code != http.StatusOK {
		t.Fatalf("status-only patch: %d %s", rec.Code, rec.Body.String())
	}
	_, reason, _ := readFindingStatus(t, pool, id)
	if reason != "triage-A" {
		t.Fatalf("empty Reason clobbered prior: got %q want %q (rank=8 regression)", reason, "triage-A")
	}

	// Non-empty Reason overrides as before.
	if rec := patchBulk(t, h, org, model.BulkUpdateRequest{
		FindingIDs: []string{id}, Status: "suppressed", Reason: "triage-B",
	}); rec.Code != http.StatusOK {
		t.Fatalf("non-empty Reason patch: %d %s", rec.Code, rec.Body.String())
	}
	_, reason, _ = readFindingStatus(t, pool, id)
	if reason != "triage-B" {
		t.Fatalf("non-empty Reason did not override: got %q want %q", reason, "triage-B")
	}
}
