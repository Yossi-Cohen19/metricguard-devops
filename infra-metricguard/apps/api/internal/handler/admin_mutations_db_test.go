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

	"github.com/go-chi/chi/v5"

	"github.com/metricguard/api/internal/license"
)

// Phase 5 Batch D DB integration tests. Skipped unless MG_TEST_DB_DSN points at
// a migrated database (must include migration 032_admin_audit_log). Validates
// the mutation/idempotency/audit safety envelope end-to-end against real
// Postgres — neither `go test ./...` nor a no-DSN CI run exercises these, so a
// staging/EC2 DSN run is required before enabling admin mutations in prod.

func setActiveRouter(h *AdminHandler) *chi.Mux {
	r := chi.NewRouter()
	r.Post("/api/v1/admin/orgs/{org_id}/set-active", h.SetOrgActive)
	r.Get("/api/v1/admin/audit-log", h.AuditLog)
	return r
}

func postSetActive(t *testing.T, router *chi.Mux, orgID, actionID, reason string, active bool) *httptest.ResponseRecorder {
	t.Helper()
	body, _ := json.Marshal(map[string]any{"action_id": actionID, "reason": reason, "active": active})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/orgs/"+orgID+"/set-active", bytes.NewReader(body))
	req.Header.Set("X-Admin-User-ID", "user_founder_test")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestAdminSetOrgActive_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	const org = "org_d_setactive_test"
	const key = "mg_ent_d_setactive_000000000000000000000000"
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key, key_hash, org_id, tier, expires_at, active)
		 VALUES ($1, $2, $3, 'enterprise', now() + interval '30 days', true)`,
		key, license.HashKey(key), org,
	); err != nil {
		t.Fatalf("seed license: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	})

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	router := setActiveRouter(h)

	const disableID = "d-setactive-disable-0001"

	// 1) Disable applies.
	rec := postSetActive(t, router, org, disableID, "customer requested suspension", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("disable: status %d, body %s", rec.Code, rec.Body.String())
	}
	var active bool
	_ = pool.QueryRow(ctx, `SELECT active FROM licenses WHERE org_id = $1`, org).Scan(&active)
	if active {
		t.Fatal("expected active=false after disable")
	}

	// 2) Replaying the SAME action_id is an idempotent no-op (already_applied).
	rec = postSetActive(t, router, org, disableID, "customer requested suspension", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("replay: status %d", rec.Code)
	}
	var replay struct {
		Applied        bool `json:"applied"`
		AlreadyApplied bool `json:"already_applied"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &replay)
	if replay.Applied || !replay.AlreadyApplied {
		t.Fatalf("replay should be already_applied; got %+v", replay)
	}
	// Exactly one audit row for the replayed action_id.
	var auditCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`, disableID).Scan(&auditCount)
	if auditCount != 1 {
		t.Fatalf("expected exactly 1 audit row for the idempotent action, got %d", auditCount)
	}

	// 3) The audit row captured actor / reason / before-after.
	var (
		actor, reason string
		before, after []byte
	)
	if err := pool.QueryRow(ctx,
		`SELECT actor_user_id, reason, before_state, after_state FROM admin_audit_log WHERE action_id = $1`,
		disableID,
	).Scan(&actor, &reason, &before, &after); err != nil {
		t.Fatalf("read audit row: %v", err)
	}
	if actor != "user_founder_test" || reason != "customer requested suspension" {
		t.Fatalf("audit actor/reason mismatch: %q / %q", actor, reason)
	}
	// Assert the before/after state STRUCTURALLY — Postgres returns JSONB with
	// spaces (`{"active": true}`), so a byte-search for compact JSON is brittle.
	var beforeState, afterState struct {
		Active bool `json:"active"`
	}
	if err := json.Unmarshal(before, &beforeState); err != nil {
		t.Fatalf("unmarshal before_state %s: %v", before, err)
	}
	if err := json.Unmarshal(after, &afterState); err != nil {
		t.Fatalf("unmarshal after_state %s: %v", after, err)
	}
	if !beforeState.Active || afterState.Active {
		t.Fatalf("audit before/after mismatch: before.active=%v (want true) after.active=%v (want false)", beforeState.Active, afterState.Active)
	}

	// 4) Re-enable with a fresh action_id.
	rec = postSetActive(t, router, org, "d-setactive-enable-0001", "issue resolved", true)
	if rec.Code != http.StatusOK {
		t.Fatalf("re-enable: status %d", rec.Code)
	}
	_ = pool.QueryRow(ctx, `SELECT active FROM licenses WHERE org_id = $1`, org).Scan(&active)
	if !active {
		t.Fatal("expected active=true after re-enable")
	}

	// 5) The org-scoped audit-log read returns both actions.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/audit-log?org_id="+org, nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("audit-log read: status %d", rec.Code)
	}
	var auditRows []map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &auditRows)
	if len(auditRows) != 2 {
		t.Fatalf("expected 2 audit rows for the org, got %d", len(auditRows))
	}
}

func TestAdminSetOrgActive_MissingOrg_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	router := setActiveRouter(h)

	rec := postSetActive(t, router, "org_does_not_exist_d_test", "d-missing-0001", "test", false)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("missing org: status %d, want 404", rec.Code)
	}
}
