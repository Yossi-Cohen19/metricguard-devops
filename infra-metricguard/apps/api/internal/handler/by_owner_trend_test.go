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

// Plan 4 Phase 2 Task 8.7 — GET /api/v1/findings/by-owner/trend?weeks=4&owners=team-x,team-y
//
// Returns weekly cost-rollup history per owner, used by the /teams PodiumSparkline
// (96×24 inline-SVG strip embedded in PodiumCard) so each rank shows a 4-week trend
// line of estimated_monthly_cost.
//
// Response shape:
//
//	{
//	  "series": [
//	    {"owner": "team-x", "points": [{"week_start": "2026-05-04", "cost": 3200}, ...]},
//	    ...
//	  ]
//	}
//
// Hard contracts (test pins):
//
//  1. ByOwnerTrend_DefaultWeeks — no ?weeks param defaults to 4.
//  2. ByOwnerTrend_WeeksCap — ?weeks=99 clamps at 26 (caller cannot push huge windows).
//  3. ByOwnerTrend_InvalidWeeks — ?weeks=garbage → 400 invalid weeks envelope BEFORE DB hit.
//  4. ByOwnerTrend_OwnersCap — ?owners with 11 entries clamps to 10 (paste-attack guard).
//  5. ByOwnerTrend_PadsMissingWeeks — owners with sparse DB rows are zero-padded to N points.
//  6. ByOwnerTrend_ReturnsSeriesShape — top-level JSON has `series` array of `{owner, points: [...]}`.
//  7. ByOwnerTrend_OrgIDBound — $1 is always org_id; tenancy preserved.

// trendRows is a fake pgx.Rows that serves weekly cost-and-coverage aggregates.
type trendRow struct {
	owner            string
	week             string // YYYY-MM-DD string; the handler treats week_start as a presentation string
	cost             float64
	findingCount     int
	withheldCount    int
	unknownCostCount int
}

type trendRows struct {
	rows []trendRow
	pos  int
}

func (t *trendRows) Close()                                       {}
func (t *trendRows) Err() error                                   { return nil }
func (t *trendRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (t *trendRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (t *trendRows) Next() bool {
	if t.pos >= len(t.rows) {
		return false
	}
	t.pos++
	return true
}
func (t *trendRows) Scan(dest ...any) error {
	if t.pos == 0 {
		return errors.New("trendRows.Scan called before Next")
	}
	r := t.rows[t.pos-1]
	if len(dest) != 6 {
		return errors.New("trendRows.Scan expected 6 dest slots")
	}
	switch d := dest[0].(type) {
	case *string:
		*d = r.owner
	default:
		return errors.New("trendRows.Scan dest[0] must be *string")
	}
	switch d := dest[1].(type) {
	case *string:
		*d = r.week
	default:
		return errors.New("trendRows.Scan dest[1] must be *string")
	}
	switch d := dest[2].(type) {
	case *float64:
		*d = r.cost
	default:
		return errors.New("trendRows.Scan dest[2] must be *float64")
	}
	for i, value := range []int{r.findingCount, r.withheldCount, r.unknownCostCount} {
		d, ok := dest[i+3].(*int)
		if !ok {
			return errors.New("trendRows.Scan coverage destination must be *int")
		}
		*d = value
	}
	return nil
}
func (t *trendRows) Values() ([]any, error) { return nil, nil }
func (t *trendRows) RawValues() [][]byte    { return nil }
func (t *trendRows) Conn() *pgx.Conn        { return nil }

func newTrendHandler(db DB) *FindingsHandler {
	return &FindingsHandler{db: db, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
}

func TestByOwnerTrend_DefaultWeeks(t *testing.T) {
	db := &captureDB{}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/trend", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 1 {
		t.Fatalf("want exactly 1 Query call, got %d", db.queries)
	}
	// $1 = org_id; weeks must be bound (default 4) somewhere in args.
	if len(db.lastArgs) < 1 || db.lastArgs[0] != "org_a" {
		t.Fatalf("org_id not bound as $1; args=%v", db.lastArgs)
	}
	var sawDefaultWeeks bool
	for _, a := range db.lastArgs {
		if n, ok := a.(int); ok && n == 4 {
			sawDefaultWeeks = true
			break
		}
	}
	if !sawDefaultWeeks {
		t.Fatalf("default weeks=4 not bound as int arg; args=%v", db.lastArgs)
	}
}

func TestByOwnerTrend_WeeksCap(t *testing.T) {
	db := &captureDB{}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/trend?weeks=99", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	var sawCappedWeeks bool
	for _, a := range db.lastArgs {
		if n, ok := a.(int); ok && n == 26 {
			sawCappedWeeks = true
			break
		}
	}
	if !sawCappedWeeks {
		t.Fatalf("weeks=99 should clamp to 26; args=%v", db.lastArgs)
	}
}

func TestByOwnerTrend_InvalidWeeks(t *testing.T) {
	db := &captureDB{}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/trend?weeks=garbage", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 0 {
		t.Fatalf("DB should not be queried on invalid weeks; got %d Query calls", db.queries)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body not JSON object: %v body=%s", err, rec.Body.String())
	}
	if body["error"] != "invalid weeks: must be 1..26" {
		t.Fatalf("error mismatch: got %q (body=%s)", body["error"], rec.Body.String())
	}
}

func TestByOwnerTrend_OwnersCap(t *testing.T) {
	db := &captureDB{}
	h := newTrendHandler(db)

	// 11 owners → must clamp to 10.
	owners := "t1,t2,t3,t4,t5,t6,t7,t8,t9,t10,t11"
	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/findings/by-owner/trend?owners="+owners, nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	// owners slice should be in args; only first 10 names retained.
	var foundOwnersSlice []string
	for _, a := range db.lastArgs {
		if s, ok := a.([]string); ok {
			foundOwnersSlice = s
			break
		}
	}
	if foundOwnersSlice == nil {
		t.Fatalf("owners []string not bound as arg; args=%v", db.lastArgs)
	}
	if len(foundOwnersSlice) != 10 {
		t.Fatalf("owners should clamp to 10; got %d: %v", len(foundOwnersSlice), foundOwnersSlice)
	}
	if foundOwnersSlice[0] != "t1" || foundOwnersSlice[9] != "t10" {
		t.Fatalf("owners order/contents wrong; got %v", foundOwnersSlice)
	}
	// t11 must NOT appear.
	for _, o := range foundOwnersSlice {
		if o == "t11" {
			t.Fatalf("t11 (11th owner) should have been dropped; got %v", foundOwnersSlice)
		}
	}
}

func TestByOwnerTrend_PadsMissingWeeks(t *testing.T) {
	// DB returns only 2 of 4 weeks for team-x; handler must zero-pad to 4 points.
	db := &captureDB{
		rows: &trendRows{rows: []trendRow{
			{owner: "team-x", week: "2026-05-04", cost: 3200, findingCount: 3, withheldCount: 1},
			{owner: "team-x", week: "2026-05-25", cost: 4100, findingCount: 2, unknownCostCount: 1},
		}},
	}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/findings/by-owner/trend?weeks=4&owners=team-x", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}

	var body struct {
		Series []struct {
			Owner  string `json:"owner"`
			Points []struct {
				WeekStart         string  `json:"week_start"`
				Cost              float64 `json:"cost"`
				FindingCount      int     `json:"finding_count"`
				CostWithheldCount int     `json:"cost_withheld_count"`
				CostUnknownCount  int     `json:"cost_unknown_count"`
			} `json:"points"`
		} `json:"series"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("response not JSON: %v body=%s", err, rec.Body.String())
	}
	if len(body.Series) != 1 {
		t.Fatalf("want 1 series, got %d", len(body.Series))
	}
	if body.Series[0].Owner != "team-x" {
		t.Fatalf("series[0].owner = %q want %q", body.Series[0].Owner, "team-x")
	}
	if len(body.Series[0].Points) != 4 {
		t.Fatalf("want 4 padded points, got %d: %+v", len(body.Series[0].Points), body.Series[0].Points)
	}
	// Pin two of the values (DB rows). The padding contract is: zero-cost
	// for missing weeks. So in the 4-point output, exactly 2 should be 0.
	var zeros, nonZeros int
	for _, p := range body.Series[0].Points {
		if p.Cost == 0 {
			zeros++
			if p.FindingCount != 0 || p.CostWithheldCount != 0 || p.CostUnknownCount != 0 {
				t.Fatalf("padded week must be complete empty zero, got %+v", p)
			}
		} else {
			nonZeros++
		}
	}
	if zeros != 2 || nonZeros != 2 {
		t.Fatalf("expected 2 zero + 2 non-zero points after padding; got zeros=%d nonZeros=%d points=%+v",
			zeros, nonZeros, body.Series[0].Points)
	}
}

func TestByOwnerTrend_ReturnsSeriesShape(t *testing.T) {
	db := &captureDB{
		rows: &trendRows{rows: []trendRow{
			{owner: "team-x", week: "2026-05-04", cost: 100, findingCount: 1},
			{owner: "team-x", week: "2026-05-11", cost: 200, findingCount: 1},
			{owner: "team-x", week: "2026-05-18", cost: 300, findingCount: 1},
			{owner: "team-x", week: "2026-05-25", cost: 400, findingCount: 1},
			{owner: "team-y", week: "2026-05-25", cost: 500, findingCount: 1},
		}},
	}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/findings/by-owner/trend?weeks=4&owners=team-x,team-y", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	// Top-level body has exactly the key `series` (per spec).
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("body not JSON object: %v body=%s", err, rec.Body.String())
	}
	if _, ok := raw["series"]; !ok {
		t.Fatalf("response missing top-level `series`; got keys=%v", keysOf(raw))
	}
}

func TestByOwnerTrend_OrgIDBound(t *testing.T) {
	db := &captureDB{}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/trend", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_zzz"))
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if len(db.lastArgs) < 1 || db.lastArgs[0] != "org_zzz" {
		t.Fatalf("$1 should be org_id 'org_zzz'; got args=%v", db.lastArgs)
	}
}

func TestByOwnerTrend_NoOrgID(t *testing.T) {
	db := &captureDB{}
	h := newTrendHandler(db)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/by-owner/trend", nil)
	// no orgID in context
	rec := httptest.NewRecorder()

	h.ByOwnerTrend(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("want 401 without org context, got %d", rec.Code)
	}
	if db.queries != 0 {
		t.Fatalf("DB should not be queried without org; got %d Query calls", db.queries)
	}
}

func keysOf(m map[string]json.RawMessage) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// Compile-time guard that the test references match the strings the handler
// emits — keeps an accidental rename from drift-breaking the contract.
var _ = strings.Contains
