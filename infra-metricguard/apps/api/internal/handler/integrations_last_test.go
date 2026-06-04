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

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Plan 4 Phase 3 Inc 11.5 — last-fired heartbeat for /api/v1/integrations/
// {provider}/last.
//
// Test surface:
//
//   1. 401 when no org context (auth gate).
//   2. 400 when provider is not in {slack, jira}.
//   3. 404 when the integration_configs row is missing for (org, provider).
//   4. 200 with {"provider":..., "last_alert_at":null} when the row exists
//      but the column is NULL (integration configured but never fired).
//   5. 200 with {"provider":..., "last_alert_at":"<rfc3339>"} when the
//      column carries a timestamp.
//   6. recordIntegrationFire UPSERTs last_alert_at = now() and tolerates
//      a missing row (the alert-dispatch sites must NEVER block on a
//      heartbeat-write failure — log + continue).
//
// All tests use captureDB from by_owner_at_test.go (already in the
// package) plus a lightweight rowStub for QueryRow paths. No DB
// connection required for any of these tests.

// scanFn lets a rowStub answer Scan(...) by writing dst values from a
// caller-supplied closure. errFn fires before the dst write to simulate
// pgx.ErrNoRows / transient errors.
type rowStub struct {
	err error
	// scan is called with the Scan dest pointers. When nil and err is
	// nil, Scan returns nil without touching dst (caller asserts via
	// the SQL/args capture, not the scanned value).
	scan func(dest ...any) error
}

func (r *rowStub) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	if r.scan != nil {
		return r.scan(dest...)
	}
	return nil
}

// lastCaptureDB is a DB that records the SQL / args of the most recent
// QueryRow + Exec call, and serves QueryRow rows from a queue so each
// call can return a different row (or error). Used by both the Last
// handler tests AND recordIntegrationFire tests.
type lastCaptureDB struct {
	queryRowSQL  string
	queryRowArgs []any
	queryRow     pgx.Row // returned by QueryRow

	execSQL  string
	execArgs []any
	execTag  pgconn.CommandTag
	execErr  error
	execs    int
}

func (c *lastCaptureDB) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	c.execSQL = sql
	c.execArgs = args
	c.execs++
	return c.execTag, c.execErr
}
func (c *lastCaptureDB) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return &emptyRows{}, nil
}
func (c *lastCaptureDB) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	c.queryRowSQL = sql
	c.queryRowArgs = args
	if c.queryRow != nil {
		return c.queryRow
	}
	return &rowStub{err: errors.New("lastCaptureDB.QueryRow: no row registered")}
}
func (c *lastCaptureDB) Begin(ctx context.Context) (pgx.Tx, error) {
	return nil, errors.New("lastCaptureDB.Begin not implemented")
}

func newLastHandler(db DB) *IntegrationsHandler {
	return &IntegrationsHandler{
		db:  db,
		log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		// cr nil — Last does not decrypt config_enc
	}
}

func doGetLast(t *testing.T, h *IntegrationsHandler, org, provider string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations/"+provider+"/last", nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("provider", provider)
	ctx := context.WithValue(req.Context(), chi.RouteCtxKey, rctx)
	if org != "" {
		ctx = context.WithValue(ctx, orgIDKey, org)
	}
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	h.Last(rec, req)
	return rec
}

func TestIntegrationsLast_NoOrgContextReturns401(t *testing.T) {
	h := newLastHandler(&lastCaptureDB{})
	rec := doGetLast(t, h, "", "slack")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("no-org: got %d body=%s, want 401", rec.Code, rec.Body.String())
	}
}

func TestIntegrationsLast_InvalidProviderReturns400(t *testing.T) {
	h := newLastHandler(&lastCaptureDB{})
	rec := doGetLast(t, h, "org_a", "pagerduty")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad provider: got %d body=%s, want 400", rec.Code, rec.Body.String())
	}
}

func TestIntegrationsLast_NoRowReturns404(t *testing.T) {
	db := &lastCaptureDB{queryRow: &rowStub{err: pgx.ErrNoRows}}
	h := newLastHandler(db)
	rec := doGetLast(t, h, "org_a", "slack")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("missing row: got %d body=%s, want 404", rec.Code, rec.Body.String())
	}
	// SQL must select last_alert_at from integration_configs and be
	// org/provider scoped (tenancy isolation).
	if !strings.Contains(db.queryRowSQL, "last_alert_at") ||
		!strings.Contains(db.queryRowSQL, "integration_configs") {
		t.Fatalf("SQL missing last_alert_at FROM integration_configs; got:\n%s", db.queryRowSQL)
	}
	if len(db.queryRowArgs) < 2 || db.queryRowArgs[0] != "org_a" || db.queryRowArgs[1] != "slack" {
		t.Fatalf("SQL must bind ($org, $provider); got args=%v", db.queryRowArgs)
	}
}

func TestIntegrationsLast_NullColumnReturnsNullJSON(t *testing.T) {
	db := &lastCaptureDB{
		queryRow: &rowStub{
			scan: func(dest ...any) error {
				// dst is *pgtype.Timestamptz or *sql.NullTime or *time.Time
				// depending on impl. For *time.Time the zero value
				// represents NULL when the column is NULL — pgx scans NULL
				// into the zero value of *time.Time only when the dest is
				// **time.Time. So the handler must use **time.Time (or
				// pgtype.Timestamptz) for nullability. The handler SHOULD
				// pass **time.Time so Scan can leave nil = NULL.
				if len(dest) != 1 {
					return errors.New("expected 1 dst")
				}
				if pp, ok := dest[0].(**time.Time); ok {
					*pp = nil
					return nil
				}
				return errors.New("dest is not **time.Time — handler must use **time.Time for NULL support")
			},
		},
	}
	h := newLastHandler(db)
	rec := doGetLast(t, h, "org_a", "slack")
	if rec.Code != http.StatusOK {
		t.Fatalf("null col: got %d body=%s, want 200", rec.Code, rec.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("unmarshal: %v body=%s", err, rec.Body.String())
	}
	if out["provider"] != "slack" {
		t.Fatalf("provider: got %v want \"slack\"", out["provider"])
	}
	if v, ok := out["last_alert_at"]; !ok {
		t.Fatalf("response missing last_alert_at key; body=%s", rec.Body.String())
	} else if v != nil {
		t.Fatalf("last_alert_at: got %v want null", v)
	}
}

func TestIntegrationsLast_TimestampReturnsRFC3339(t *testing.T) {
	want := time.Date(2026, 6, 4, 12, 34, 56, 0, time.UTC)
	db := &lastCaptureDB{
		queryRow: &rowStub{
			scan: func(dest ...any) error {
				pp := dest[0].(**time.Time)
				t := want
				*pp = &t
				return nil
			},
		},
	}
	h := newLastHandler(db)
	rec := doGetLast(t, h, "org_a", "jira")
	if rec.Code != http.StatusOK {
		t.Fatalf("ts col: got %d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Provider    string     `json:"provider"`
		LastAlertAt *time.Time `json:"last_alert_at"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if out.Provider != "jira" {
		t.Fatalf("provider: got %q want jira", out.Provider)
	}
	if out.LastAlertAt == nil || !out.LastAlertAt.Equal(want) {
		t.Fatalf("last_alert_at: got %v want %v", out.LastAlertAt, want)
	}
}

func TestRecordIntegrationFire_UpsertsLastAlertAt(t *testing.T) {
	db := &lastCaptureDB{execTag: pgconn.NewCommandTag("UPDATE 1")}
	recordIntegrationFire(db, context.Background(), "org_a", "slack", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if db.execs != 1 {
		t.Fatalf("recordIntegrationFire: got %d Exec calls, want 1", db.execs)
	}
	if !strings.Contains(db.execSQL, "last_alert_at") ||
		!strings.Contains(db.execSQL, "integration_configs") {
		t.Fatalf("SQL missing last_alert_at UPDATE; got:\n%s", db.execSQL)
	}
	// Must be tenant-scoped on (org_id, provider) — never blanket UPDATE.
	if len(db.execArgs) < 2 || db.execArgs[0] != "org_a" || db.execArgs[1] != "slack" {
		t.Fatalf("UPDATE args must be ($org, $provider); got %v", db.execArgs)
	}
}

func TestRecordIntegrationFire_NeverPanicsOnDBError(t *testing.T) {
	// A heartbeat-write failure must NOT propagate up to the alert
	// dispatch path. The alert already fired; the heartbeat is best-
	// effort. Log + swallow.
	db := &lastCaptureDB{execErr: errors.New("connection refused")}
	// Should not panic and must not return an error to the caller.
	recordIntegrationFire(db, context.Background(), "org_a", "slack", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if db.execs != 1 {
		t.Fatalf("recordIntegrationFire: got %d Exec calls, want 1", db.execs)
	}
}

func TestRecordIntegrationFire_RejectsInvalidProvider(t *testing.T) {
	// Defense in depth: callers should already filter, but if a bogus
	// provider name leaks in, never write to the DB with it (would let
	// a future caller silently create rows with garbage providers).
	db := &lastCaptureDB{}
	recordIntegrationFire(db, context.Background(), "org_a", "pagerduty", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if db.execs != 0 {
		t.Fatalf("recordIntegrationFire must not Exec for invalid provider; got %d calls SQL=%s", db.execs, db.execSQL)
	}
}

func TestRecordIntegrationFire_RejectsEmptyOrg(t *testing.T) {
	db := &lastCaptureDB{}
	recordIntegrationFire(db, context.Background(), "", "slack", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if db.execs != 0 {
		t.Fatalf("recordIntegrationFire must not Exec for empty org; got %d calls", db.execs)
	}
}
