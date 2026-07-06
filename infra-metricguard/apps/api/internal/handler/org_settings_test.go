package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func quietOrgSettingsLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestNormalizeScaleProfileJSON(t *testing.T) {
	raw := []byte(`{
		"registered_users": 200000,
		"tenants": 300,
		"archetype_overrides": {
			"dynamic_template": 1234,
			"unknown_dynamic": null
		}
	}`)
	got, err := normalizeScaleProfileJSON(raw)
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if got.RegisteredUsers == nil || *got.RegisteredUsers != 200000 {
		t.Fatalf("registered_users = %v", got.RegisteredUsers)
	}
	if got.Tenants == nil || *got.Tenants != 300 {
		t.Fatalf("tenants = %v", got.Tenants)
	}
	if got.ArchetypeOverrides["dynamic_template"] != 1234 {
		t.Fatalf("dynamic_template override = %v", got.ArchetypeOverrides)
	}
	if _, ok := got.ArchetypeOverrides["unknown_dynamic"]; ok {
		t.Fatal("null archetype override should be omitted")
	}
}

func TestNormalizeScaleProfileJSONRejectsInvalidValues(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{"unknown top-level", `{"employees": 10}`, `unknown scale_profile field "employees"`},
		{"zero friendly", `{"registered_users": 0}`, "registered_users must be a positive integer"},
		{"negative friendly", `{"tenants": -1}`, "tenants must be a positive integer"},
		{"too large", `{"daily_requests": 10000000001}`, "daily_requests must be <= 10000000000"},
		{"unknown archetype", `{"archetype_overrides": {"repo_name": 12}}`, `unknown archetype override "repo_name"`},
		{"zero archetype", `{"archetype_overrides": {"user_id": 0}}`, "archetype_overrides.user_id must be a positive integer"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := normalizeScaleProfileJSON([]byte(tc.raw))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error = %v, want containing %q", err, tc.want)
			}
		})
	}
}

func TestOrgSettingsPatchRequiresDashboardProxyToken(t *testing.T) {
	h := NewOrgSettingsHandler(nil, quietOrgSettingsLogger(), "internal-token")
	req := httptest.NewRequest(
		http.MethodPatch,
		"/api/v1/org/settings",
		bytes.NewReader([]byte(`{"scale_profile":{"registered_users":100}}`)),
	)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_settings_proxy"))
	rec := httptest.NewRecorder()

	h.Patch(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}
}

func TestOrgSettingsGetDefault_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	org := "org_settings_get_" + uuid.NewString()[:8]
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM org_settings WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM org_settings WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	h := NewOrgSettingsHandler(pool, quietOrgSettingsLogger())
	req := httptest.NewRequest(http.MethodGet, "/api/v1/org/settings", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	rec := httptest.NewRecorder()

	h.Get(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET status %d, body %s", rec.Code, rec.Body.String())
	}
	var got OrgSettingsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.ScaleProfile.RegisteredUsers != nil || got.UpdatedAt != nil {
		t.Fatalf("expected empty default settings, got %+v", got)
	}
}

func TestOrgSettingsPatchPersistsAndAudits_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	org := "org_settings_patch_" + uuid.NewString()[:8]
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM org_settings WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM org_settings WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	h := NewOrgSettingsHandler(pool, quietOrgSettingsLogger(), "internal-token")
	body := []byte(`{"scale_profile":{"registered_users":250000,"tenants":125,"archetype_overrides":{"dynamic_template":777}}}`)
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/org/settings", bytes.NewReader(body))
	req.Header.Set("X-Internal-Provision-Token", "internal-token")
	req.Header.Set("X-MG-Actor-User-ID", "user_settings_admin")
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	rec := httptest.NewRecorder()

	h.Patch(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH status %d, body %s", rec.Code, rec.Body.String())
	}
	var got OrgSettingsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.ScaleProfile.RegisteredUsers == nil || *got.ScaleProfile.RegisteredUsers != 250000 {
		t.Fatalf("registered_users response = %+v", got.ScaleProfile.RegisteredUsers)
	}
	if got.ScaleProfile.ArchetypeOverrides["dynamic_template"] != 777 {
		t.Fatalf("override response = %+v", got.ScaleProfile.ArchetypeOverrides)
	}
	if got.UpdatedBy != "user_settings_admin" || got.UpdatedAt == nil {
		t.Fatalf("metadata response = %+v", got)
	}

	var storedUsers int64
	var updatedBy string
	if err := pool.QueryRow(ctx,
		`SELECT (scale_profile->>'registered_users')::bigint, updated_by
		   FROM org_settings WHERE org_id = $1`,
		org,
	).Scan(&storedUsers, &updatedBy); err != nil {
		t.Fatalf("read stored settings: %v", err)
	}
	if storedUsers != 250000 || updatedBy != "user_settings_admin" {
		t.Fatalf("stored settings = users %d updated_by %q", storedUsers, updatedBy)
	}

	var action, actor string
	var after []byte
	if err := pool.QueryRow(ctx,
		`SELECT action, actor_user_id, after_state
		   FROM admin_audit_log
		  WHERE org_id = $1 AND action = 'org.scale_profile.update'
		  ORDER BY created_at DESC LIMIT 1`,
		org,
	).Scan(&action, &actor, &after); err != nil {
		t.Fatalf("read audit: %v", err)
	}
	if action != "org.scale_profile.update" || actor != "user_settings_admin" {
		t.Fatalf("audit action/actor = %q/%q", action, actor)
	}
	if !bytes.Contains(after, []byte(`"registered_users": 250000`)) &&
		!bytes.Contains(after, []byte(`"registered_users":250000`)) {
		t.Fatalf("audit after_state missing profile: %s", after)
	}
}
