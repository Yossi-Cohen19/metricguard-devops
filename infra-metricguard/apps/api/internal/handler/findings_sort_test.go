package handler

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// Plan 2 Inc 3 Task 3.3 — exercise the new ?sort=cost branch on GET /api/v1/findings.
//
// The plan sketch referenced non-existent helpers (newTestDB / seedFindingsForSort /
// testLogger). We follow the sibling pattern in findings_evidence_db_test.go
// (MG_TEST_DB_DSN gating + per-test org cleanup) and inline a tiny seed helper.

type sortSeedRow struct {
	ID        string
	Owner     string
	Cost      float64
	CreatedAt time.Time
}

func sortTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping findings sort DB test")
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

func seedFindingsForSort(t *testing.T, pool *pgxpool.Pool, orgID, repo string, rows []sortSeedRow) string {
	t.Helper()
	ctx := context.Background()
	reportID := uuid.NewString()

	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, orgID, repo,
	); err != nil {
		t.Fatalf("seed sarif_report: %v", err)
	}

	for _, r := range rows {
		createdAt := r.CreatedAt
		if createdAt.IsZero() {
			createdAt = time.Now().UTC()
		}
		owner := r.Owner
		if owner == "" {
			owner = "team-unassigned"
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO findings (id, report_id, org_id, rule_id, severity, message, repository,
			                       file_path, estimated_monthly_cost, status, owner, created_at)
			 VALUES ($1, $2, $3, $4, 'high', 'seeded', $5, 'svc/h.go', $6, 'open', $7, $8)`,
			r.ID, reportID, orgID, "MG-GO-SSA-PARAM", repo, r.Cost, owner, createdAt,
		); err != nil {
			t.Fatalf("seed finding %s: %v", r.ID, err)
		}
	}

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE report_id = $1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgID)
	})

	return reportID
}

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// TestFindingsList_SortByCostDesc — when ?sort=cost is present, ORDER BY
// flips to estimated_monthly_cost DESC NULLS LAST, then created_at DESC.
func TestFindingsList_SortByCostDesc(t *testing.T) {
	pool := sortTestPool(t)
	defer pool.Close()

	orgID := "org_sortcost_" + uuid.NewString()[:8]
	repo := "acme/payments"
	// IDs must be valid UUIDs — the findings.id column is UUID.
	f1 := uuid.NewString()
	f2 := uuid.NewString()
	f3 := uuid.NewString()
	now := time.Now().UTC()
	seedFindingsForSort(t, pool, orgID, repo, []sortSeedRow{
		{ID: f1, Owner: "team-payments", Cost: 100, CreatedAt: now.Add(-3 * time.Hour)},
		{ID: f2, Owner: "team-payments", Cost: 5000, CreatedAt: now.Add(-2 * time.Hour)},
		{ID: f3, Owner: "team-payments", Cost: 800, CreatedAt: now.Add(-1 * time.Hour)},
	})

	h := &FindingsHandler{db: pool, log: quietLogger()}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings?owner=team-payments&sort=cost&limit=10", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()

	h.List(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Findings []model.FindingSummary `json:"findings"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if len(resp.Findings) != 3 {
		t.Fatalf("want 3 findings, got %d", len(resp.Findings))
	}
	gotIDs := []string{resp.Findings[0].ID, resp.Findings[1].ID, resp.Findings[2].ID}
	wantIDs := []string{f2, f3, f1} // 5000 → 800 → 100
	for i := range gotIDs {
		if gotIDs[i] != wantIDs[i] {
			t.Fatalf("sort=cost: position %d want %s got %s (full: %v)", i, wantIDs[i], gotIDs[i], gotIDs)
		}
	}
}

// TestFindingsList_DefaultSortUnchanged — pin the regression: when sort is
// absent, ORDER BY created_at DESC holds (most-recent first), regardless of
// cost. Protects pre-existing callers from a silent reorder.
func TestFindingsList_DefaultSortUnchanged(t *testing.T) {
	pool := sortTestPool(t)
	defer pool.Close()

	orgID := "org_defaultsort_" + uuid.NewString()[:8]
	repo := "acme/orders"
	older := uuid.NewString()
	newer := uuid.NewString()
	seedFindingsForSort(t, pool, orgID, repo, []sortSeedRow{
		// `older` has the higher cost — if a default-sort regression flipped to
		// cost-sort, `older` would lead and this test would fail.
		{ID: older, Owner: "team-orders", Cost: 999, CreatedAt: time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)},
		{ID: newer, Owner: "team-orders", Cost: 1, CreatedAt: time.Date(2024, 2, 1, 0, 0, 0, 0, time.UTC)},
	})

	h := &FindingsHandler{db: pool, log: quietLogger()}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings?owner=team-orders", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()
	h.List(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Findings []model.FindingSummary `json:"findings"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if len(resp.Findings) != 2 {
		t.Fatalf("want 2 findings, got %d", len(resp.Findings))
	}
	if resp.Findings[0].ID != newer {
		t.Fatalf("default sort: want newest first (%s), got %s", newer, resp.Findings[0].ID)
	}
}

func TestFindingsList_FindingIDsFilterAccepts229IDs(t *testing.T) {
	pool := sortTestPool(t)
	defer pool.Close()

	orgID := "org_filter_ids_" + uuid.NewString()[:8]
	repo := "acme/bulk-filter"
	rows := make([]sortSeedRow, 229)
	ids := make([]string, 229)
	now := time.Now().UTC()
	for i := range rows {
		ids[i] = uuid.NewString()
		rows[i] = sortSeedRow{
			ID:        ids[i],
			Owner:     "team-filter",
			Cost:      float64(i + 1),
			CreatedAt: now.Add(time.Duration(i) * time.Second),
		}
	}
	seedFindingsForSort(t, pool, orgID, repo, rows)

	h := &FindingsHandler{db: pool, log: quietLogger()}
	req := httptest.NewRequest(
		http.MethodGet,
		"/api/v1/findings?limit=300&finding_ids="+strings.Join(ids, ","),
		nil,
	)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()
	h.List(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("229 finding_ids: want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Findings []model.FindingSummary `json:"findings"`
		Total    int                    `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if resp.Total != 229 || len(resp.Findings) != 229 {
		t.Fatalf("229 finding_ids response total=%d len=%d", resp.Total, len(resp.Findings))
	}
}

func TestNormalizeFindingIDsRejectsAboveBulkCap(t *testing.T) {
	ids := make([]string, maxFindingIDsFilter+1)
	for i := range ids {
		ids[i] = uuid.NewString()
	}
	if _, ok := normalizeFindingIDs(strings.Join(ids[:maxFindingIDsFilter], ",")); !ok {
		t.Fatalf("%d finding_ids should be accepted", maxFindingIDsFilter)
	}
	if _, ok := normalizeFindingIDs(strings.Join(ids, ",")); ok {
		t.Fatalf("%d finding_ids should be rejected", maxFindingIDsFilter+1)
	}
}
