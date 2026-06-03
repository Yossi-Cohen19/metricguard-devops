package handler

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// writeError emits a structured 4xx/5xx error envelope. The shape is the
// flat existing {"error": <code>, "message": <human>, ...kv} contract every
// frontend client (lib/api-server.ts, the CLI's license endpoints) already
// parses, so callers can migrate one-by-one without coordinated frontend
// changes. Extra fields are appended via key/value pairs: writeError(w, 429,
// "license_rotation_cooldown", "license keys can be rotated …", "retry_after_s", n).
// Odd-length kv is silently dropped to keep the call site forgiving.
//
// Pre-existing bespoke map[string]any sites can migrate to writeError 1:1;
// typed model.* 2xx responses stay on writeJSON. (rank=70)
func writeError(w http.ResponseWriter, status int, code, message string, kv ...any) {
	body := map[string]any{"error": code, "message": message}
	for i := 0; i+1 < len(kv); i += 2 {
		k, ok := kv[i].(string)
		if !ok || k == "" {
			continue
		}
		body[k] = kv[i+1]
	}
	writeJSON(w, status, body)
}

// DB is the subset of *pgxpool.Pool the handlers use. *pgxpool.Pool satisfies it
// directly (used for the bypass/master path: auth, public endpoints, background
// jobs, admin). OrgScopedDB also satisfies it and adds RLS scoping (B-2 RLS).
type DB interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Begin(ctx context.Context) (pgx.Tx, error)
}

// errNoOrgContext fails closed: an org-scoped query with no org in context must
// error, never silently run unscoped.
var errNoOrgContext = errors.New("handler: org-scoped DB used without org context")

// OrgScopedDB runs every operation as the RLS-enforced role with
// `SET LOCAL app.org_id = <org from ctx>` inside a transaction, so the database
// itself enforces tenant isolation (defense-in-depth over the app-layer
// `WHERE org_id = $1`). Used only for handlers whose endpoints all run behind
// LicenseAuth (org is always in context).
type OrgScopedDB struct {
	app *pgxpool.Pool
}

// NewScopedDB returns an OrgScopedDB over the RLS-enforced pool, or — when that
// pool is nil (the app role / MG_DB_APP_* is not configured) — the master pool
// unchanged, so RLS scoping is inert and behavior is identical to today. This is
// what keeps the migration safe to ship before the app-role credentials exist.
func NewScopedDB(app *pgxpool.Pool, master DB) DB {
	if app == nil {
		return master
	}
	return &OrgScopedDB{app: app}
}

func (d *OrgScopedDB) beginScoped(ctx context.Context) (pgx.Tx, error) {
	org, _ := ctx.Value(orgIDKey).(string)
	if org == "" {
		return nil, errNoOrgContext
	}
	tx, err := d.app.Begin(ctx)
	if err != nil {
		return nil, err
	}
	// set_config(.., is_local=true) == SET LOCAL: scoped to this tx, auto-cleared
	// on commit/rollback, so a pooled connection never leaks one org's id to the
	// next request.
	if _, err := tx.Exec(ctx, "SELECT set_config('app.org_id', $1, true)", org); err != nil {
		_ = tx.Rollback(ctx)
		return nil, err
	}
	return tx, nil
}

func (d *OrgScopedDB) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	tx, err := d.beginScoped(ctx)
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, sql, args...)
	if err != nil {
		return tag, err
	}
	return tag, tx.Commit(ctx)
}

func (d *OrgScopedDB) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	tx, err := d.beginScoped(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, err
	}
	return &txRows{Rows: rows, tx: tx, ctx: ctx}, nil
}

func (d *OrgScopedDB) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	tx, err := d.beginScoped(ctx)
	if err != nil {
		return errRow{err}
	}
	return &txRow{tx: tx, ctx: ctx, sql: sql, args: args}
}

func (d *OrgScopedDB) Begin(ctx context.Context) (pgx.Tx, error) {
	// Returns a tx with app.org_id already set; the caller's Commit/Rollback
	// ends the SET LOCAL scope.
	return d.beginScoped(ctx)
}

// txRows commits the wrapping transaction when the caller closes the rows.
type txRows struct {
	pgx.Rows
	tx  pgx.Tx
	ctx context.Context
}

func (r *txRows) Close() {
	r.Rows.Close()
	// rank=74: rollback on error keeps the abstraction honest. For SELECT-only
	// flow, commit-vs-rollback is semantically equivalent, but if a future
	// caller wraps a write tx through this path, rollback-on-error stops the
	// silent commit of a partial write.
	if r.Rows.Err() != nil {
		_ = r.tx.Rollback(r.ctx)
		return
	}
	_ = r.tx.Commit(r.ctx)
}

// txRow runs the query and commits the wrapping transaction on Scan.
type txRow struct {
	tx   pgx.Tx
	ctx  context.Context
	sql  string
	args []any
}

func (r *txRow) Scan(dest ...any) error {
	// rank=74: rollback on Scan error keeps the abstraction honest. Same
	// rationale as txRows.Close — read-only commit-vs-rollback is equivalent
	// today, but if a future write path ever wraps through here, rollback
	// stops the silent commit of a torn write.
	if err := r.tx.QueryRow(r.ctx, r.sql, r.args...).Scan(dest...); err != nil {
		_ = r.tx.Rollback(r.ctx)
		return err
	}
	return r.tx.Commit(r.ctx)
}

// errRow carries a deferred error (e.g. missing org context) to Scan time so
// QueryRow can satisfy pgx.Row without panicking.
type errRow struct{ err error }

func (e errRow) Scan(...any) error { return e.err }
