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
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Plan 4 Phase 2 Task 8.5 — period-aware GET /api/v1/findings/by-owner?at=<RFC3339>.
//
// Three pins:
//
//  1. ByOwnerAt_WithValidAt — when ?at=<RFC3339> is present, the SQL grows a
//     period-snapshot predicate
//
//         created_at <= $X AND (resolved_at IS NULL OR resolved_at > $X)
//
//     and the parsed timestamp is bound as a positional arg. Captured via a
//     stub DB that records SQL + args without round-tripping postgres.
//
//  2. ByOwnerAt_InvalidAt — ?at=<garbage> returns 400 with the documented
//     error envelope {"error":"invalid at: must be RFC3339"} BEFORE the DB
//     is queried. Verified by failing the test if Query is called at all.
//
//  3. ByOwnerAt_NoAtIsByteIdentical — when ?at is absent, the handler's SQL
//     and args match the pre-Task-8.5 baseline (single $1 = org_id, no
//     created_at/resolved_at predicate). Regression guard: existing
//     TeamsKpiStrip rendering must not break.

// captureDB is a minimal handler.DB satisfier that records the last Query
// call and serves an empty result set. Used instead of pgxmock (not a project
// dep) — the test only needs to inspect SQL/args shape, not driver behavior.
type captureDB struct {
	lastSQL  string
	lastArgs []any
	queries  int
	// rows controls what Query returns. nil → emptyRows.
	rows pgx.Rows
}

func (c *captureDB) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, nil
}
func (c *captureDB) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	c.lastSQL = sql
	c.lastArgs = args
	c.queries++
	if c.rows != nil {
		return c.rows, nil
	}
	return &emptyRows{}, nil
}
func (c *captureDB) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return errRow{err: errors.New("captureDB.QueryRow not implemented")}
}
func (c *captureDB) Begin(ctx context.Context) (pgx.Tx, error) {
	return nil, errors.New("captureDB.Begin not implemented")
}

// emptyRows: a pgx.Rows with no rows, no error. Just enough to satisfy the
// handler's iteration loop (rows.Next()==false → exit, rows.Err()==nil).
type emptyRows struct{}

func (e *emptyRows) Close()                                       {}
func (e *emptyRows) Err() error                                   { return nil }
func (e *emptyRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (e *emptyRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (e *emptyRows) Next() bool                                   { return false }
func (e *emptyRows) Scan(dest ...any) error                       { return errors.New("emptyRows.Scan: no rows") }
func (e *emptyRows) Values() ([]any, error)                       { return nil, nil }
func (e *emptyRows) RawValues() [][]byte                          { return nil }
func (e *emptyRows) Conn() *pgx.Conn                              { return nil }

func newByOwnerHandler(db DB) *FindingsHandler {
	return &FindingsHandler{db: db, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
}

func TestByOwnerAt_WithValidAt(t *testing.T) {
	db := &captureDB{}
	h := newByOwnerHandler(db)

	at := "2026-04-30T00:00:00Z"
	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/findings/by-owner?at="+at, nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwner(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 1 {
		t.Fatalf("want exactly 1 Query call, got %d", db.queries)
	}
	if !strings.Contains(db.lastSQL, "created_at <=") {
		t.Fatalf("SQL missing created_at predicate; got:\n%s", db.lastSQL)
	}
	if !strings.Contains(db.lastSQL, "resolved_at IS NULL") {
		t.Fatalf("SQL missing resolved_at predicate; got:\n%s", db.lastSQL)
	}
	if !strings.Contains(db.lastSQL, "resolved_at >") {
		t.Fatalf("SQL missing resolved_at> predicate; got:\n%s", db.lastSQL)
	}
	// Parsed timestamp bound as one of the args; must match RFC3339 parse.
	want, err := time.Parse(time.RFC3339, at)
	if err != nil {
		t.Fatalf("test setup: parse %q: %v", at, err)
	}
	var foundParsedAt bool
	for _, a := range db.lastArgs {
		if ts, ok := a.(time.Time); ok && ts.Equal(want) {
			foundParsedAt = true
			break
		}
	}
	if !foundParsedAt {
		t.Fatalf("parsed ?at timestamp not bound as arg; args=%v", db.lastArgs)
	}
	// org_id still bound as first arg ($1) — preserves tenancy isolation.
	if len(db.lastArgs) < 1 || db.lastArgs[0] != "org_a" {
		t.Fatalf("org_id not bound as $1; args=%v", db.lastArgs)
	}
}

func TestByOwnerAt_InvalidAt(t *testing.T) {
	db := &captureDB{}
	h := newByOwnerHandler(db)

	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/findings/by-owner?at=garbage", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwner(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 0 {
		t.Fatalf("DB should not be queried on invalid ?at; got %d Query calls", db.queries)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body not JSON object: %v body=%s", err, rec.Body.String())
	}
	if body["error"] != "invalid at: must be RFC3339" {
		t.Fatalf("error mismatch: got %q want %q (body=%s)",
			body["error"], "invalid at: must be RFC3339", rec.Body.String())
	}
}

func TestByOwnerAt_NoAtIsByteIdentical(t *testing.T) {
	db := &captureDB{}
	h := newByOwnerHandler(db)

	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/findings/by-owner", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.ByOwner(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if db.queries != 1 {
		t.Fatalf("want exactly 1 Query call, got %d", db.queries)
	}
	// No ?at → no period-snapshot predicate. Pre-Task-8.5 behavior preserved.
	if strings.Contains(db.lastSQL, "created_at <=") {
		t.Fatalf("SQL unexpectedly includes created_at predicate without ?at; got:\n%s", db.lastSQL)
	}
	if strings.Contains(db.lastSQL, "resolved_at IS NULL") {
		t.Fatalf("SQL unexpectedly includes resolved_at predicate without ?at; got:\n%s", db.lastSQL)
	}
	// Single positional arg = $1 (org_id).
	if len(db.lastArgs) != 1 {
		t.Fatalf("want exactly 1 arg (org_id only), got %d: %v", len(db.lastArgs), db.lastArgs)
	}
	if db.lastArgs[0] != "org_a" {
		t.Fatalf("$1 should be org_id 'org_a'; got %v", db.lastArgs[0])
	}
}
