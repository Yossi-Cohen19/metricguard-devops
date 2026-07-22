package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// P6-SEC-014 (D-18) — the two audit-logging gaps recorded by the Phase 6
// review, closed and pinned.
//
//	Gap 1: integration create/delete had PUT/toggle structured-log coverage
//	       but no durable row. There is no DELETE route in source (verified:
//	       no `DELETE FROM integration_configs` outside test fixtures), so the
//	       hook lands on the transition that actually removes an integration —
//	       a PUT that disables it.
//	Gap 2: raw-report reads were structured-log-only, with live log forwarding
//	       documented absent in OPERATIONS_MANUAL.
//
// FALSIFICATION: every assertion below is written so that deleting the audit
// INSERT from the handler makes the test FAIL, not pass quietly. The row
// count is pinned against the number of successful actions (not `> 0`), the
// rejected-action cases assert ZERO rows, and the redaction cases assert the
// absence of specific secret values that the handler had in hand at the time.
//
// The `_DB` tests skip unless MG_TEST_DB_DSN points at a migrated database
// (must include 032_admin_audit_log).

// --- Gap 1: pure transition + redaction units (no DB) ---

func TestIntegrationAuditActionTransitions(t *testing.T) {
	cases := []struct {
		name          string
		existed       bool
		wasEnabled    bool
		willBeEnabled bool
		wantAction    string
	}{
		{"first PUT creates", false, false, true, integrationAuditCreate},
		{"first PUT creating a disabled row is still a create", false, false, false, integrationAuditCreate},
		{"off to on is an enable", true, false, true, integrationAuditEnable},
		{"on to off is the removal-equivalent disable", true, true, false, integrationAuditDisable},
		{"on to on is an update", true, true, true, integrationAuditUpdate},
		{"off to off is an update", true, false, false, integrationAuditUpdate},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			action, reason := integrationAuditAction(tc.existed, tc.wasEnabled, tc.willBeEnabled)
			if action != tc.wantAction {
				t.Fatalf("action = %q, want %q", action, tc.wantAction)
			}
			if strings.TrimSpace(reason) == "" {
				t.Fatal("reason must be non-empty — admin_audit_log.reason is NOT NULL")
			}
		})
	}
}

func TestIntegrationAuditActorFallsBackAndIsBounded(t *testing.T) {
	newReq := func(actor string, set bool) *http.Request {
		r := httptest.NewRequest(http.MethodPut, "/api/v1/integrations/slack", nil)
		if set {
			r.Header.Set("X-MG-Actor-User-ID", actor)
		}
		return r
	}

	if got := integrationAuditActor(newReq("", false)); got != "dashboard" {
		t.Fatalf("missing header actor = %q, want %q", got, "dashboard")
	}
	if got := integrationAuditActor(newReq("   ", true)); got != "dashboard" {
		t.Fatalf("blank header actor = %q, want %q", got, "dashboard")
	}
	if got := integrationAuditActor(newReq("  user_abc  ", true)); got != "user_abc" {
		t.Fatalf("trimmed actor = %q, want %q", got, "user_abc")
	}
	long := strings.Repeat("z", 5000)
	if got := integrationAuditActor(newReq(long, true)); len(got) != 200 {
		t.Fatalf("oversized actor len = %d, want 200 (unbounded header write into audit table)", len(got))
	}
}

// TestConfiguredFieldNamesNeverLeaksValues is the redaction pin for gap 1.
// admin_audit_log is not an encrypted column; the decrypted cfg map handed to
// the audit builder holds live credentials. Names may be recorded, values
// must never be.
func TestConfiguredFieldNamesNeverLeaksValues(t *testing.T) {
	secrets := map[string]string{
		"webhook_url":              "https://hooks.slack.com/services/T00/B00/XXXXSECRETXXXX",
		"api_token":                "jira_tok_SUPERSECRET_9f3b",
		"aws_secret_access_key":    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		"gcp_service_account_json": `{"private_key":"-----BEGIN PRIVATE KEY-----AAA"}`,
		"signoz_api_key":           "sigz_live_abcdef123456",
		"min_severity":             "high",
		"tempo_url":                "",
	}

	got := configuredFieldNames(secrets)

	want := []string{
		"api_token", "aws_secret_access_key", "gcp_service_account_json",
		"min_severity", "signoz_api_key", "webhook_url",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("configured field names = %v, want %v (sorted, empty values dropped)", got, want)
	}

	encoded, err := json.Marshal(got)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	for key, value := range secrets {
		if value == "" || key == "min_severity" {
			continue
		}
		if bytes.Contains(encoded, []byte(value)) {
			t.Fatalf("field-name list leaked the value of %q into the audit payload: %s", key, encoded)
		}
	}
}

// --- Gap 1: DB-backed lifecycle coverage ---

func putIntegrationAs(t *testing.T, h *IntegrationsHandler, org, provider, actor string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPut, "/api/v1/integrations/"+provider, bytes.NewReader(raw))
	if actor != "" {
		req.Header.Set("X-MG-Actor-User-ID", actor)
	}
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("provider", provider)
	ctx := context.WithValue(req.Context(), chi.RouteCtxKey, rctx)
	ctx = context.WithValue(ctx, orgIDKey, org)
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	h.Toggle(rec, req)
	return rec
}

// auditActionsFor returns every admin_audit_log action for an org, oldest
// first. created_at has NOW() resolution inside a statement, so `id` is not
// an ordering key — the tie-break is on the insertion sequence recorded in
// after_state where the test needs strict ordering.
func auditActionsFor(t *testing.T, pool *pgxpool.Pool, org string) []string {
	t.Helper()
	rows, err := pool.Query(context.Background(),
		`SELECT action FROM admin_audit_log WHERE org_id = $1 ORDER BY created_at ASC, action ASC`,
		org)
	if err != nil {
		t.Fatalf("read audit actions: %v", err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var a string
		if err := rows.Scan(&a); err != nil {
			t.Fatalf("scan action: %v", err)
		}
		out = append(out, a)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate actions: %v", err)
	}
	return out
}

func seedAuditedIntegrationOrg(t *testing.T, pool *pgxpool.Pool, org string) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `DELETE FROM integration_configs WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM integration_configs WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

func TestIntegrationsToggleWritesLifecycleAuditRows_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xB4))
	org := "org_sec014_lifecycle_" + uuid.NewString()[:8]
	seedAuditedIntegrationOrg(t, pool, org)

	const webhook = "https://hooks.slack.com/services/T111/B222/SEC014LIFECYCLE"

	// 1. create (first PUT, enabled)
	if rec := putIntegrationAs(t, h, org, "slack", "user_lifecycle", map[string]any{
		"enabled": true, "webhook_url": webhook,
	}); rec.Code != http.StatusOK {
		t.Fatalf("create PUT: %d %s", rec.Code, rec.Body.String())
	}
	// 2. update (still enabled, severity change only)
	if rec := putIntegrationAs(t, h, org, "slack", "user_lifecycle", map[string]any{
		"enabled": true, "min_severity": "high",
	}); rec.Code != http.StatusOK {
		t.Fatalf("update PUT: %d %s", rec.Code, rec.Body.String())
	}
	// 3. disable — the removal-equivalent transition, the row gap 1 is about
	if rec := putIntegrationAs(t, h, org, "slack", "user_lifecycle", map[string]any{
		"enabled": false,
	}); rec.Code != http.StatusOK {
		t.Fatalf("disable PUT: %d %s", rec.Code, rec.Body.String())
	}
	// 4. re-enable
	if rec := putIntegrationAs(t, h, org, "slack", "user_lifecycle", map[string]any{
		"enabled": true,
	}); rec.Code != http.StatusOK {
		t.Fatalf("re-enable PUT: %d %s", rec.Code, rec.Body.String())
	}

	got := auditActionsFor(t, pool, org)
	want := []string{
		integrationAuditCreate,
		integrationAuditUpdate,
		integrationAuditDisable,
		integrationAuditEnable,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("audit actions = %v, want exactly %v (one row per mutation, in order)", got, want)
	}

	// Actor, reason and the disable transition's before/after states.
	var actor, reason string
	var before, after []byte
	if err := pool.QueryRow(context.Background(),
		`SELECT actor_user_id, reason, before_state, after_state
		   FROM admin_audit_log WHERE org_id = $1 AND action = $2`,
		org, integrationAuditDisable,
	).Scan(&actor, &reason, &before, &after); err != nil {
		t.Fatalf("read disable row: %v", err)
	}
	if actor != "user_lifecycle" {
		t.Fatalf("actor = %q, want the forwarded dashboard user id", actor)
	}
	if !strings.Contains(reason, "slack") {
		t.Fatalf("reason %q does not name the provider", reason)
	}
	var beforeState, afterState struct {
		Exists           bool     `json:"exists"`
		Enabled          bool     `json:"enabled"`
		ConfiguredFields []string `json:"configured_fields"`
	}
	if err := json.Unmarshal(before, &beforeState); err != nil {
		t.Fatalf("before_state: %v", err)
	}
	if err := json.Unmarshal(after, &afterState); err != nil {
		t.Fatalf("after_state: %v", err)
	}
	if !beforeState.Exists || !beforeState.Enabled {
		t.Fatalf("disable before_state = %+v, want an existing enabled integration", beforeState)
	}
	if afterState.Enabled {
		t.Fatalf("disable after_state = %+v, want enabled=false", afterState)
	}
	if len(beforeState.ConfiguredFields) == 0 {
		t.Fatalf("before_state.configured_fields empty — the audit row records nothing about what was configured")
	}
}

// TestIntegrationsToggleAuditRowRedactsSecrets_DB pins that no credential the
// handler decrypted reaches admin_audit_log.
func TestIntegrationsToggleAuditRowRedactsSecrets_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xC7))
	org := "org_sec014_redaction_" + uuid.NewString()[:8]
	seedAuditedIntegrationOrg(t, pool, org)

	const (
		base    = "https://acme.atlassian.net"
		email   = "ops@acme.example"
		token   = "jira_tok_SEC014_MUST_NOT_APPEAR"
		projKey = "OPS"
	)
	if rec := putIntegrationAs(t, h, org, "jira", "user_redaction", map[string]any{
		"enabled":          true,
		"jira_base_url":    base,
		"jira_email":       email,
		"jira_api_token":   token,
		"jira_project_key": projKey,
	}); rec.Code != http.StatusOK {
		t.Fatalf("jira PUT: %d %s", rec.Code, rec.Body.String())
	}

	var before, after []byte
	if err := pool.QueryRow(context.Background(),
		`SELECT before_state, after_state
		   FROM admin_audit_log WHERE org_id = $1 AND action = $2`,
		org, integrationAuditCreate,
	).Scan(&before, &after); err != nil {
		t.Fatalf("read create row: %v", err)
	}
	blob := append(append([]byte{}, before...), after...)

	for _, secret := range []string{token, email} {
		if bytes.Contains(blob, []byte(secret)) {
			t.Fatalf("audit row leaked credential material %q: %s", secret, blob)
		}
	}
	// The field NAME must be there — otherwise the row says nothing about
	// which credential the change touched and the redaction is vacuous.
	if !bytes.Contains(after, []byte("api_token")) {
		t.Fatalf("after_state does not record the api_token field name: %s", after)
	}
}

// TestIntegrationsRejectedToggleWritesNoAuditRow_DB is the second half of the
// falsification: an audit row must not appear for an action that did not
// happen. A slack enable without a webhook is rejected at 400 before the
// upsert, so the table must stay empty for that org.
func TestIntegrationsRejectedToggleWritesNoAuditRow_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xD2))
	org := "org_sec014_rejected_" + uuid.NewString()[:8]
	seedAuditedIntegrationOrg(t, pool, org)

	if rec := putIntegrationAs(t, h, org, "slack", "user_rejected", map[string]any{
		"enabled": true,
	}); rec.Code != http.StatusBadRequest {
		t.Fatalf("enable-without-webhook status = %d, want 400: %s", rec.Code, rec.Body.String())
	}
	if got := auditActionsFor(t, pool, org); len(got) != 0 {
		t.Fatalf("rejected mutation wrote audit rows %v, want none", got)
	}

	var configRows int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM integration_configs WHERE org_id = $1`, org,
	).Scan(&configRows); err != nil {
		t.Fatalf("count configs: %v", err)
	}
	if configRows != 0 {
		t.Fatalf("rejected mutation persisted %d integration_configs rows, want 0", configRows)
	}
}

// TestIntegrationsToggleAuditRowPassesRLS_DB is the deployment-shape guard for
// gap 1. IntegrationsHandler runs on the RLS-scoped pool in production
// (main.go wires it with NewScopedDB), and migration 037 puts admin_audit_log
// under the same `org_id = current_setting('app.org_id')` policy with FORCE
// ROW LEVEL SECURITY. The new audit insert is fail-closed, so if the policy
// rejected it, every integration toggle would start returning 500 the moment
// MG_DB_APP_* is configured — an outage the master-pool tests above cannot
// see. This exercises the real path: the non-BYPASSRLS role, scoped by
// context, writing its own org's audit row.
//
// Requires MG_TEST_DB_APP_DSN (the metricguard_app DSN) in addition to
// MG_TEST_DB_DSN; skips otherwise.
func TestIntegrationsToggleAuditRowPassesRLS_DB(t *testing.T) {
	masterDSN := os.Getenv("MG_TEST_DB_DSN")
	appDSN := os.Getenv("MG_TEST_DB_APP_DSN")
	if masterDSN == "" || appDSN == "" {
		t.Skip("MG_TEST_DB_DSN / MG_TEST_DB_APP_DSN not set — skipping RLS-scoped audit test")
	}
	ctx := context.Background()

	master, err := pgxpool.New(ctx, masterDSN)
	if err != nil {
		t.Skipf("master pool: %v", err)
	}
	defer master.Close()
	app, err := pgxpool.New(ctx, appDSN)
	if err != nil {
		t.Skipf("app pool: %v", err)
	}
	defer app.Close()

	org := "org_sec014_rls_" + uuid.NewString()[:8]
	_, _ = master.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = master.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = master.Exec(ctx, `DELETE FROM integration_configs WHERE org_id = $1`, org)
		_, _ = master.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	scoped := &OrgScopedDB{app: app}
	h := NewIntegrationsHandler(scoped, slog.New(slog.NewTextHandler(discardWriter{}, nil)), newTestCrypto(t, 0xE9))

	rec := putIntegrationAs(t, h, org, "slack", "user_rls", map[string]any{
		"enabled":     true,
		"webhook_url": "https://hooks.slack.com/services/T333/B444/SEC014RLS",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("scoped PUT status = %d (RLS rejected the fail-closed audit insert?): %s",
			rec.Code, rec.Body.String())
	}

	// Read back as the bypass master: the row must exist and be attributed to
	// this org.
	var action string
	if err := master.QueryRow(ctx,
		`SELECT action FROM admin_audit_log WHERE org_id = $1`, org,
	).Scan(&action); err != nil {
		t.Fatalf("audit row absent under RLS-scoped write: %v", err)
	}
	if action != integrationAuditCreate {
		t.Fatalf("action = %q, want %q", action, integrationAuditCreate)
	}

	// And the config row committed in the same transaction.
	var enabled bool
	if err := master.QueryRow(ctx,
		`SELECT enabled FROM integration_configs WHERE org_id = $1 AND provider = 'slack'`, org,
	).Scan(&enabled); err != nil {
		t.Fatalf("integration_configs row absent: %v", err)
	}
	if !enabled {
		t.Fatal("integration_configs.enabled = false, want true")
	}
}

// --- Gap 2: raw-report read audit row ---

func TestAdminRawReportWritesAuditRow_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	org := "org_sec014_rawread_" + uuid.NewString()[:8]
	reportID := uuid.NewString()
	const repo = "acme/payments"
	// A recognisable marker inside the SARIF body. If the audit row ever
	// starts copying report content, this string shows up and fails the test.
	const bodyMarker = "SEC014_SARIF_BODY_MUST_NOT_BE_COPIED"
	rawReport := `{"version":"2.1.0","runs":[],"note":"` + bodyMarker + `"}`

	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report)
		 VALUES ($1, $2, $3, $4::jsonb)`,
		reportID, org, repo, rawReport,
	); err != nil {
		t.Fatalf("seed sarif report: %v", err)
	}

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(discardWriter{}, nil)))
	router := rawReportDBRouter(h)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/reports/"+reportID+"/raw", nil)
	req.Header.Set("X-Admin-User-ID", "user_founder_sec014")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("raw report status = %d: %s", rec.Code, rec.Body.String())
	}

	var actor, action, reason string
	var before, after []byte
	if err := pool.QueryRow(ctx,
		`SELECT actor_user_id, action, reason, before_state, after_state
		   FROM admin_audit_log WHERE org_id = $1 ORDER BY created_at DESC LIMIT 1`,
		org,
	).Scan(&actor, &action, &reason, &before, &after); err != nil {
		t.Fatalf("read audit row (gap 2 row absent?): %v", err)
	}
	if action != adminRawReportReadAction {
		t.Fatalf("action = %q, want %q", action, adminRawReportReadAction)
	}
	if actor != "user_founder_sec014" {
		t.Fatalf("actor = %q, want the AdminGuard-verified X-Admin-User-ID", actor)
	}
	if strings.TrimSpace(reason) == "" {
		t.Fatal("reason empty — admin_audit_log.reason is NOT NULL")
	}
	if before != nil {
		t.Fatalf("before_state = %s, want NULL for a read", before)
	}

	var afterState struct {
		ReportID   string `json:"report_id"`
		Repository string `json:"repository"`
		Bytes      int    `json:"bytes"`
		Served     bool   `json:"served"`
	}
	if err := json.Unmarshal(after, &afterState); err != nil {
		t.Fatalf("after_state: %v", err)
	}
	if afterState.ReportID != reportID || afterState.Repository != repo {
		t.Fatalf("after_state = %+v, want the report id and repository that were read", afterState)
	}
	if !afterState.Served {
		t.Fatalf("after_state.served = false for a 200 response: %+v", afterState)
	}
	if afterState.Bytes <= 0 {
		t.Fatalf("after_state.bytes = %d, want the blob size", afterState.Bytes)
	}
	if bytes.Contains(after, []byte(bodyMarker)) {
		t.Fatalf("audit row copied SARIF report content: %s", after)
	}

	// Exactly one row per read — a second GET adds exactly one more.
	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/admin/reports/"+reportID+"/raw", nil)
	req2.Header.Set("X-Admin-User-ID", "user_founder_sec014")
	router.ServeHTTP(httptest.NewRecorder(), req2)

	var count int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM admin_audit_log WHERE org_id = $1 AND action = $2`,
		org, adminRawReportReadAction,
	).Scan(&count); err != nil {
		t.Fatalf("count audit rows: %v", err)
	}
	if count != 2 {
		t.Fatalf("audit rows after 2 reads = %d, want 2 (one per access)", count)
	}
}

// TestAdminRawReportMissingReportWritesNoAuditRow_DB pins the 404 boundary:
// nothing was disclosed and there is no org to attribute the access to, so no
// row is written. Without this, an attacker probing report ids could write
// unbounded rows into the audit table.
func TestAdminRawReportMissingReportWritesNoAuditRow_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	missingID := uuid.NewString()
	var beforeCount int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM admin_audit_log WHERE action = $1`, adminRawReportReadAction,
	).Scan(&beforeCount); err != nil {
		t.Fatalf("count before: %v", err)
	}

	h := NewAdminHandler(pool, slog.New(slog.NewTextHandler(discardWriter{}, nil)))
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/reports/"+missingID+"/raw", nil)
	req.Header.Set("X-Admin-User-ID", "user_founder_sec014")
	rec := httptest.NewRecorder()
	rawReportDBRouter(h).ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404: %s", rec.Code, rec.Body.String())
	}

	var afterCount int
	if err := pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM admin_audit_log WHERE action = $1`, adminRawReportReadAction,
	).Scan(&afterCount); err != nil {
		t.Fatalf("count after: %v", err)
	}
	if afterCount != beforeCount {
		t.Fatalf("404 wrote %d audit rows, want 0", afterCount-beforeCount)
	}
}

type discardWriter struct{}

func (discardWriter) Write(p []byte) (int, error) { return len(p), nil }
