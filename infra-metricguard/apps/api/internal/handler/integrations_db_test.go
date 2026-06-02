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
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
)

// Audit batch rank=22 — IntegrationsHandler coverage. Pins the
// partial-PUT merge invariant (a follow-up PUT must NOT blank previously
// stored secrets), the per-provider enable preconditions, the
// invalid-provider 400, the missing-org 401, and the at-rest envelope
// encryption isolation across crypto.Crypto DEKs.
//
// Skipped unless MG_TEST_DB_DSN points at a migrated PostgreSQL.

func newIntegrationsHandler(t *testing.T, pool *pgxpool.Pool, cr *crypto.Crypto) *IntegrationsHandler {
	t.Helper()
	return NewIntegrationsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)), cr)
}

func newTestCrypto(t *testing.T, fillByte byte) *crypto.Crypto {
	t.Helper()
	cr, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{fillByte}, 32)}, "v1")
	if err != nil {
		t.Fatalf("new crypto: %v", err)
	}
	return cr
}

func seedIntegrationOrg(t *testing.T, pool *pgxpool.Pool, org string) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM integration_configs WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM integration_configs WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

func putIntegration(t *testing.T, h *IntegrationsHandler, org, provider string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPut, "/api/v1/integrations/"+provider, bytes.NewReader(raw))
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("provider", provider)
	ctx := context.WithValue(req.Context(), chi.RouteCtxKey, rctx)
	if org != "" {
		ctx = context.WithValue(ctx, orgIDKey, org)
	}
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	h.Toggle(rec, req)
	return rec
}

func getIntegrations(t *testing.T, h *IntegrationsHandler, org string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations", nil)
	if org != "" {
		req = req.WithContext(context.WithValue(context.Background(), orgIDKey, org))
	}
	rec := httptest.NewRecorder()
	h.List(rec, req)
	return rec
}

func readStoredConfigBlob(t *testing.T, pool *pgxpool.Pool, org, provider string) (enc []byte, enabled bool) {
	t.Helper()
	if err := pool.QueryRow(context.Background(),
		`SELECT config_enc, enabled FROM integration_configs WHERE org_id = $1 AND provider = $2`,
		org, provider,
	).Scan(&enc, &enabled); err != nil {
		t.Fatalf("read stored blob: %v", err)
	}
	return
}

func TestIntegrations_SlackEnableWithoutWebhookReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xA1))
	const org = "org_integrations_slack_no_webhook"
	seedIntegrationOrg(t, pool, org)

	rec := putIntegration(t, h, org, "slack", map[string]any{"enabled": true})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("enable-no-webhook: %d %s", rec.Code, rec.Body.String())
	}
	if want := "slack webhook URL is required"; !bytes.Contains(rec.Body.Bytes(), []byte(want)) {
		t.Fatalf("expected error %q in body, got: %s", want, rec.Body.String())
	}
}

func TestIntegrations_SlackPutWithWebhookSucceedsAndDecrypts(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	cr := newTestCrypto(t, 0xA2)
	h := newIntegrationsHandler(t, pool, cr)
	const org = "org_integrations_slack_webhook"
	seedIntegrationOrg(t, pool, org)

	webhook := "https://hooks.slack.com/services/T000/B000/secret"
	rec := putIntegration(t, h, org, "slack", map[string]any{
		"enabled":     true,
		"webhook_url": webhook,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("slack put: %d %s", rec.Code, rec.Body.String())
	}

	enc, enabled := readStoredConfigBlob(t, pool, org, "slack")
	if !enabled {
		t.Fatalf("enabled flag not persisted")
	}
	pt, err := cr.Decrypt(enc, LabelConfig)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	var stored map[string]string
	if err := json.Unmarshal(pt, &stored); err != nil {
		t.Fatalf("unmarshal pt: %v", err)
	}
	if stored["webhook_url"] != webhook {
		t.Fatalf("webhook persisted incorrectly: got %q want %q", stored["webhook_url"], webhook)
	}
}

func TestIntegrations_SlackPartialPutPreservesWebhook(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	cr := newTestCrypto(t, 0xA3)
	h := newIntegrationsHandler(t, pool, cr)
	const org = "org_integrations_slack_partial_put"
	seedIntegrationOrg(t, pool, org)

	webhook := "https://hooks.slack.com/services/T1/B1/keep-me"
	first := putIntegration(t, h, org, "slack", map[string]any{
		"enabled":     true,
		"webhook_url": webhook,
	})
	if first.Code != http.StatusOK {
		t.Fatalf("seed put: %d %s", first.Code, first.Body.String())
	}

	// Partial PUT: only min_severity. The merge regression guard at
	// integrations.go L196-202 must NOT blank webhook_url.
	second := putIntegration(t, h, org, "slack", map[string]any{
		"enabled":      true,
		"min_severity": "high",
	})
	if second.Code != http.StatusOK {
		t.Fatalf("partial put: %d %s", second.Code, second.Body.String())
	}

	enc, _ := readStoredConfigBlob(t, pool, org, "slack")
	pt, err := cr.Decrypt(enc, LabelConfig)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	var stored map[string]string
	if err := json.Unmarshal(pt, &stored); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if stored["webhook_url"] != webhook {
		t.Fatalf("webhook clobbered by partial PUT: got %q want %q", stored["webhook_url"], webhook)
	}
	if stored["min_severity"] != "high" {
		t.Fatalf("min_severity not applied: got %q", stored["min_severity"])
	}
}

func TestIntegrations_JiraPartialPutPreservesAllCredentials(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	cr := newTestCrypto(t, 0xA4)
	h := newIntegrationsHandler(t, pool, cr)
	const org = "org_integrations_jira_partial_put"
	seedIntegrationOrg(t, pool, org)

	seedFields := map[string]any{
		"enabled":          true,
		"jira_base_url":    "https://example.atlassian.net",
		"jira_email":       "ops@example.com",
		"jira_api_token":   "tok_jira_keep",
		"jira_project_key": "MG",
	}
	first := putIntegration(t, h, org, "jira", seedFields)
	if first.Code != http.StatusOK {
		t.Fatalf("seed: %d %s", first.Code, first.Body.String())
	}

	second := putIntegration(t, h, org, "jira", map[string]any{
		"enabled":      true,
		"min_severity": "high",
	})
	if second.Code != http.StatusOK {
		t.Fatalf("partial: %d %s", second.Code, second.Body.String())
	}

	enc, _ := readStoredConfigBlob(t, pool, org, "jira")
	pt, err := cr.Decrypt(enc, LabelConfig)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	var stored map[string]string
	if err := json.Unmarshal(pt, &stored); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	for k, want := range map[string]string{
		"base_url":    "https://example.atlassian.net",
		"email":       "ops@example.com",
		"api_token":   "tok_jira_keep",
		"project_key": "MG",
	} {
		if stored[k] != want {
			t.Fatalf("partial put clobbered jira[%q]: got %q want %q", k, stored[k], want)
		}
	}
}

func TestIntegrations_JiraEnableWithMissingCredentialsReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xA5))
	const org = "org_integrations_jira_partial_creds"
	seedIntegrationOrg(t, pool, org)

	rec := putIntegration(t, h, org, "jira", map[string]any{
		"enabled":       true,
		"jira_base_url": "https://example.atlassian.net",
		"jira_email":    "ops@example.com",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("missing-creds: %d %s", rec.Code, rec.Body.String())
	}
	if want := "jira base_url, email, api_token, and project_key are required"; !bytes.Contains(rec.Body.Bytes(), []byte(want)) {
		t.Fatalf("expected jira 4-field guard message, got: %s", rec.Body.String())
	}
}

func TestIntegrations_PutGarbageProviderReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xA6))
	const org = "org_integrations_bad_provider"
	seedIntegrationOrg(t, pool, org)

	rec := putIntegration(t, h, org, "pagerduty", map[string]any{"enabled": false})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("garbage provider: %d %s", rec.Code, rec.Body.String())
	}
	if want := "invalid provider"; !bytes.Contains(rec.Body.Bytes(), []byte(want)) {
		t.Fatalf("expected %q in body, got: %s", want, rec.Body.String())
	}
}

func TestIntegrations_NoOrgContextReturns401(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newIntegrationsHandler(t, pool, newTestCrypto(t, 0xA7))

	put := putIntegration(t, h, "", "slack", map[string]any{"enabled": false})
	if put.Code != http.StatusUnauthorized {
		t.Fatalf("PUT no org: %d %s", put.Code, put.Body.String())
	}
	get := getIntegrations(t, h, "")
	if get.Code != http.StatusUnauthorized {
		t.Fatalf("GET no org: %d %s", get.Code, get.Body.String())
	}
}

func TestIntegrations_DEKIsolationViaFreshCrypto(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	const org = "org_integrations_dek_isolation"
	seedIntegrationOrg(t, pool, org)

	// Persist a slack config under DEK v1 = 0xA8.
	crWrite := newTestCrypto(t, 0xA8)
	hWrite := newIntegrationsHandler(t, pool, crWrite)
	webhook := "https://hooks.slack.com/services/T9/B9/dek-iso"
	if rec := putIntegration(t, hWrite, org, "slack", map[string]any{
		"enabled":     true,
		"webhook_url": webhook,
	}); rec.Code != http.StatusOK {
		t.Fatalf("seed: %d %s", rec.Code, rec.Body.String())
	}

	enc, _ := readStoredConfigBlob(t, pool, org, "slack")

	// A fresh Crypto with a DIFFERENT DEK (also labelled "v1" but a
	// different 32-byte key) must fail to decrypt the row — AES-GCM
	// integrity ensures envelope isolation across rotation.
	crOther := newTestCrypto(t, 0xB8)
	if _, err := crOther.Decrypt(enc, LabelConfig); err == nil {
		t.Fatalf("expected Decrypt to fail under a different DEK, got nil error")
	}

	// The original Crypto still round-trips.
	pt, err := crWrite.Decrypt(enc, LabelConfig)
	if err != nil {
		t.Fatalf("original DEK Decrypt: %v", err)
	}
	var stored map[string]string
	if err := json.Unmarshal(pt, &stored); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if stored["webhook_url"] != webhook {
		t.Fatalf("round-trip mismatch: got %q want %q", stored["webhook_url"], webhook)
	}
}
