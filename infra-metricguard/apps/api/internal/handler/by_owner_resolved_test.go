package handler

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Plan 4 Phase 2 Task 8.9 — GET /api/v1/findings/by-owner/resolved
//
// Returns owners ranked by SUM(estimated_monthly_cost) over resolved findings
// in the lookback window, plus median_days_to_fix via
// percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM
// resolved_at - created_at) / 86400). Drives the WallOfFame card.
//
// Response shape (array — mirrors /by-owner):
//
//	[
//	  {"name":"team-x","display_name":"Team X","resolved_cost_per_month":4200,
//	   "findings_closed":3,"median_days_to_fix":2.5},
//	  ...
//	]
//
// Hard contracts (test pins):
//
//  1. ByOwnerResolved_NoOrgID — missing org context → 401, no DB query.
//  2. ByOwnerResolved_OrgIDBound — $1 is always org_id; tenancy preserved.
//  3. ByOwnerResolved_QueriesResolvedRows — SQL filters status='resolved' and
//     binds resolved_at IS NOT NULL.
//  4. ByOwnerResolved_ReturnsShape — JSON array of
//     {name, display_name, resolved_cost_per_month, findings_closed,
//     median_days_to_fix}.
//  5. ByOwnerResolved_RankedByCost — ORDER BY resolved_cost_per_month DESC
//     (sum of estimated_monthly_cost across closed findings).
//  6. ByOwnerResolved_EmptyArrayOnNoRows — when no resolved rows exist,
//     returns `[]` (not `null`) so the frontend renders the teaching empty
//     state cleanly.
//  7. ByOwnerResolved_UsesPercentileCont — SQL uses percentile_cont(0.5)
//     WITHIN GROUP ORDER BY for median_days_to_fix.

// resolvedRow is one (owner, display, cost, closed, median_days) tuple.
type resolvedRow struct {
	owner            string
	displayName      *string
	cost             float64
	withheldCount    int
	unknownCostCount int
	closed           int
	median           float64
}

type resolvedRows struct {
	rows []resolvedRow
	pos  int
}

func (r *resolvedRows) Close()                                       {}
func (r *resolvedRows) Err() error                                   { return nil }
func (r *resolvedRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (r *resolvedRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *resolvedRows) Next() bool {
	if r.pos >= len(r.rows) {
		return false
	}
	r.pos++
	return true
}
func (r *resolvedRows) Scan(dest ...any) error {
	if r.pos == 0 {
		return errors.New("resolvedRows.Scan called before Next")
	}
	row := r.rows[r.pos-1]
	if len(dest) != 7 {
		return errors.New("resolvedRows.Scan expected 7 dest slots")
	}
	if d, ok := dest[0].(*string); ok {
		*d = row.owner
	} else {
		return errors.New("resolvedRows.Scan dest[0] must be *string")
	}
	if d, ok := dest[1].(**string); ok {
		*d = row.displayName
	} else {
		return errors.New("resolvedRows.Scan dest[1] must be **string")
	}
	if d, ok := dest[2].(*float64); ok {
		*d = row.cost
	} else {
		return errors.New("resolvedRows.Scan dest[2] must be *float64")
	}
	if d, ok := dest[3].(*int); ok {
		*d = row.withheldCount
	} else {
		return errors.New("resolvedRows.Scan dest[3] must be *int")
	}
	if d, ok := dest[4].(*int); ok {
		*d = row.unknownCostCount
	} else {
		return errors.New("resolvedRows.Scan dest[4] must be *int")
	}
	if d, ok := dest[5].(*int); ok {
		*d = row.closed
	} else {
		return errors.New("resolvedRows.Scan dest[5] must be *int")
	}
	if d, ok := dest[6].(*float64); ok {
		*d = row.median
	} else {
		return errors.New("resolvedRows.Scan dest[6] must be *float64")
	}
	return nil
}
func (r *resolvedRows) Values() ([]any, error) { return nil, nil }
func (r *resolvedRows) RawValues() [][]byte    { return nil }
func (r *resolvedRows) Conn() *pgx.Conn        { return nil }

func newResolvedHandler(db DB) *FindingsHandler {
	return &FindingsHandler{db: db, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
}

func TestByOwnerResolved_NoOrgID(t *testing.T) {
	db := &captureDB{}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("want 401 without org context, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 0 {
		t.Fatalf("DB should not be queried without org; got %d Query calls", db.queries)
	}
}

func TestByOwnerResolved_OrgIDBound(t *testing.T) {
	db := &captureDB{}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_zzz"))
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if len(db.lastArgs) < 1 || db.lastArgs[0] != "org_zzz" {
		t.Fatalf("$1 should be org_id 'org_zzz'; got args=%v", db.lastArgs)
	}
}

func TestByOwnerResolved_QueriesResolvedRows(t *testing.T) {
	db := &captureDB{}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 1 {
		t.Fatalf("want exactly 1 Query call, got %d", db.queries)
	}
	// SQL must filter to resolved rows.
	if !strings.Contains(db.lastSQL, "resolved_at IS NOT NULL") {
		t.Fatalf("SQL missing 'resolved_at IS NOT NULL' filter; got:\n%s", db.lastSQL)
	}
	if !strings.Contains(db.lastSQL, "'resolved'") {
		t.Fatalf("SQL missing status='resolved' filter; got:\n%s", db.lastSQL)
	}
}

func TestByOwnerResolved_UsesPercentileCont(t *testing.T) {
	db := &captureDB{}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	// percentile_cont(0.5) WITHIN GROUP — pinned because the median is the
	// load-bearing number on the WallOfFame card.
	if !strings.Contains(db.lastSQL, "percentile_cont(0.5)") {
		t.Fatalf("SQL missing percentile_cont(0.5); got:\n%s", db.lastSQL)
	}
	if !strings.Contains(db.lastSQL, "WITHIN GROUP") {
		t.Fatalf("SQL missing WITHIN GROUP; got:\n%s", db.lastSQL)
	}
}

func TestByOwnerResolved_ReturnsShape(t *testing.T) {
	disp := "Team X"
	db := &captureDB{
		rows: &resolvedRows{rows: []resolvedRow{
			{owner: "team-x", displayName: &disp, cost: 4200, withheldCount: 1,
				unknownCostCount: 2, closed: 6, median: 2.5},
		}},
	}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	var body []struct {
		Name                 string  `json:"name"`
		DisplayName          string  `json:"display_name"`
		ResolvedCostPerMonth float64 `json:"resolved_cost_per_month"`
		CostWithheldCount    int     `json:"cost_withheld_count"`
		CostUnknownCount     int     `json:"cost_unknown_count"`
		FindingsClosed       int     `json:"findings_closed"`
		MedianDaysToFix      float64 `json:"median_days_to_fix"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("response not JSON array: %v body=%s", err, rec.Body.String())
	}
	if len(body) != 1 {
		t.Fatalf("want 1 row, got %d", len(body))
	}
	if body[0].Name != "team-x" {
		t.Fatalf("name = %q want %q", body[0].Name, "team-x")
	}
	if body[0].DisplayName != "Team X" {
		t.Fatalf("display_name = %q want %q", body[0].DisplayName, "Team X")
	}
	if body[0].ResolvedCostPerMonth != 4200 {
		t.Fatalf("resolved_cost_per_month = %v want 4200", body[0].ResolvedCostPerMonth)
	}
	if body[0].CostWithheldCount != 1 || body[0].CostUnknownCount != 2 {
		t.Fatalf("resolved coverage counts = (%d,%d) want (1,2)",
			body[0].CostWithheldCount, body[0].CostUnknownCount)
	}
	if body[0].FindingsClosed != 6 {
		t.Fatalf("findings_closed = %d want 6", body[0].FindingsClosed)
	}
	if body[0].MedianDaysToFix != 2.5 {
		t.Fatalf("median_days_to_fix = %v want 2.5", body[0].MedianDaysToFix)
	}
}

func TestByOwnerResolved_RankedByCost(t *testing.T) {
	db := &captureDB{}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	// SQL must ORDER BY the summed cost descending so the WallOfFame podium
	// renders highest-impact teams first without a client-side resort.
	if !strings.Contains(db.lastSQL, "ORDER BY") {
		t.Fatalf("SQL missing ORDER BY; got:\n%s", db.lastSQL)
	}
	// We pin the desc direction loosely: the alias might be resolved_cost or
	// SUM(...); test that DESC appears in the ORDER clause.
	lower := strings.ToLower(db.lastSQL)
	if !strings.Contains(lower, "order by") || !strings.Contains(lower, " desc") {
		t.Fatalf("SQL ORDER BY must include DESC; got:\n%s", db.lastSQL)
	}
}

func TestByOwnerResolved_EmptyArrayOnNoRows(t *testing.T) {
	db := &captureDB{}
	h := newResolvedHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/resolved", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerResolved(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	// MUST be `[]`, never `null` — the frontend depends on the array branch
	// to trigger the teaching empty state.
	if strings.TrimSpace(rec.Body.String()) != "[]" {
		t.Fatalf("expected empty JSON array '[]'; got %q", rec.Body.String())
	}
}
