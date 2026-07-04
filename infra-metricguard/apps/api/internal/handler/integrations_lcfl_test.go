// Sprint 2.2 — Wave-3 Frontend LCFL: Go API tests for LCFL provider
// helpers in integrations.go. Lives in the same package so it can call
// the unexported helpers directly.
package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/metricguard/api/internal/crypto"
)

func TestIsLcflProvider(t *testing.T) {
	for _, p := range []string{"prometheus", "datadog", "cloudwatch", "gcp", "azure", "mimir", "tempo", "signoz", "otel"} {
		if !IsLcflProvider(p) {
			t.Errorf("IsLcflProvider(%q) = false; want true", p)
		}
	}
	for _, p := range []string{"", "jira", "slack", "teams", "PROMETHEUS", "lcfl", "opentelemetry"} {
		if IsLcflProvider(p) {
			t.Errorf("IsLcflProvider(%q) = true; want false", p)
		}
	}
}

func TestIntegrationsDashboardMutationProxyTokenRequired(t *testing.T) {
	h := NewIntegrationsHandler(nil, slog.Default(), nil, "internal-token")
	for _, tt := range []struct {
		name   string
		method string
		path   string
		call   func(http.ResponseWriter, *http.Request)
	}{
		{name: "toggle", method: http.MethodPut, path: "/api/v1/integrations/slack", call: h.Toggle},
		{name: "test", method: http.MethodPost, path: "/api/v1/integrations/slack/test", call: h.Test},
	} {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, strings.NewReader(`{"enabled":false}`))
			req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_token_guard"))
			rec := httptest.NewRecorder()
			tt.call(rec, req)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("status = %d, want %d; body=%s", rec.Code, http.StatusForbidden, rec.Body.String())
			}
		})
	}
}

func TestDecodeConfigStrictFailsClosedOnBadEncryptedConfig(t *testing.T) {
	good, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x11}, 32)}, "v1")
	if err != nil {
		t.Fatalf("good crypto: %v", err)
	}
	wrong, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x22}, 32)}, "v1")
	if err != nil {
		t.Fatalf("wrong crypto: %v", err)
	}
	enc, err := good.Encrypt([]byte(`{"prometheus_token":"keep"}`), LabelConfig)
	if err != nil {
		t.Fatalf("encrypt config: %v", err)
	}

	if _, err := decodeConfigStrict(wrong, enc); !errors.Is(err, errConfigDecryptFailed) {
		t.Fatalf("decodeConfigStrict must fail closed on bad ciphertext, got %v", err)
	}

	if _, err := decodeConfigStrict(nil, nil); !errors.Is(err, errConfigDecryptFailed) {
		t.Fatalf("decodeConfigStrict must fail closed when config_enc is missing, got %v", err)
	}
}

func TestLcflValidateRequired(t *testing.T) {
	type tc struct {
		name     string
		provider string
		cfg      map[string]string
		wantErr  string // substring; empty = wantNil
	}
	cases := []tc{
		// Prometheus — URL required; auth optional (BLOCK#3 fix matches
		// the scanner contract at engines/live_providers/__init__.py:225).
		{"prom_url_missing", "prometheus", map[string]string{}, "prometheus_url is required"},
		{"prom_url_only_ok", "prometheus", map[string]string{"prometheus_url": "https://p.example/"}, ""},
		{"prom_token_ok", "prometheus", map[string]string{
			"prometheus_url":   "https://p.example/",
			"prometheus_token": "tok",
		}, ""},
		{"prom_basic_auth_ok", "prometheus", map[string]string{
			"prometheus_url":             "https://p.example/",
			"prometheus_basic_auth_user": "u",
			"prometheus_basic_auth_pass": "p",
		}, ""},
		{"prom_token_and_basic_rejected", "prometheus", map[string]string{
			"prometheus_url":             "https://p.example/",
			"prometheus_token":           "tok",
			"prometheus_basic_auth_user": "u",
			"prometheus_basic_auth_pass": "p",
		}, "mutually exclusive"},
		{"prom_basic_user_without_pass", "prometheus", map[string]string{
			"prometheus_url":             "https://p.example/",
			"prometheus_basic_auth_user": "u",
		}, "BOTH"},
		{"prom_basic_pass_without_user", "prometheus", map[string]string{
			"prometheus_url":             "https://p.example/",
			"prometheus_basic_auth_pass": "p",
		}, "BOTH"},
		// DataDog
		{"dd_missing_all", "datadog", map[string]string{}, "datadog_api_key"},
		{"dd_missing_site", "datadog", map[string]string{
			"datadog_api_key": "a", "datadog_app_key": "b",
		}, "datadog_site"},
		{"dd_complete", "datadog", map[string]string{
			"datadog_api_key": "a", "datadog_app_key": "b", "datadog_site": "datadoghq.com",
		}, ""},
		// CloudWatch (aws)
		{"aws_missing", "cloudwatch", map[string]string{}, "aws_access_key_id"},
		{"aws_complete", "cloudwatch", map[string]string{
			"aws_access_key_id":     "AKIA",
			"aws_secret_access_key": "s",
		}, ""},
		// GCP
		{"gcp_missing", "gcp", map[string]string{}, "gcp_service_account_json"},
		{"gcp_complete", "gcp", map[string]string{
			"gcp_service_account_json": `{"type":"service_account"}`,
		}, ""},
		// Azure
		{"azure_missing_all", "azure", map[string]string{}, "azure_tenant_id"},
		{"azure_complete", "azure", map[string]string{
			"azure_tenant_id":       "t",
			"azure_client_id":       "c",
			"azure_client_secret":   "s",
			"azure_subscription_id": "sub",
			"azure_resource_uri":    "/subscriptions/sub/...",
		}, ""},
		// Grafana Mimir
		{"mimir_missing_url", "mimir", map[string]string{}, "mimir_url is required"},
		{"mimir_complete_url_only", "mimir", map[string]string{
			"mimir_url": "https://mimir.example/",
		}, ""},
		// Grafana Tempo
		{"tempo_missing_url", "tempo", map[string]string{}, "tempo_url is required"},
		{"tempo_complete_url_only", "tempo", map[string]string{
			"tempo_url": "https://tempo.example/",
		}, ""},
		{"tempo_token_and_basic_rejected", "tempo", map[string]string{
			"tempo_url":        "https://tempo.example/",
			"tempo_token":      "tok",
			"tempo_basic_auth": "u:p",
		}, "mutually exclusive"},
		// SigNoz
		{"signoz_missing_api_key", "signoz", map[string]string{
			"signoz_url": "https://signoz.example/",
		}, "signoz_url and signoz_api_key"},
		{"signoz_complete", "signoz", map[string]string{
			"signoz_url":     "https://signoz.example/",
			"signoz_api_key": "key",
		}, ""},
		// OTel router row: backend choice is required, then validation delegates
		// to that backend's normal credential contract.
		{"otel_missing_backend", "otel", map[string]string{}, "otel_backend"},
		{"otel_bad_backend", "otel", map[string]string{
			"otel_backend": "jaeger",
		}, "otel_backend"},
		{"otel_prometheus_missing_url", "otel", map[string]string{
			"otel_backend": "prometheus",
		}, "prometheus_url is required"},
		{"otel_prometheus_complete", "otel", map[string]string{
			"otel_backend":   "prometheus",
			"prometheus_url": "https://prom.example/",
		}, ""},
		{"otel_mimir_complete", "otel", map[string]string{
			"otel_backend": "mimir",
			"mimir_url":    "https://mimir.example/",
		}, ""},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			err := lcflValidateRequired(tt.provider, tt.cfg)
			if tt.wantErr == "" {
				if err != nil {
					t.Errorf("lcflValidateRequired returned %v; want nil", err)
				}
				return
			}
			if err == nil {
				t.Errorf("lcflValidateRequired returned nil; want error containing %q", tt.wantErr)
				return
			}
			if !strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("lcflValidateRequired error %q does not contain %q", err.Error(), tt.wantErr)
			}
		})
	}
}

func TestPopulateLcflResponseMaskingHonored(t *testing.T) {
	cfg := map[string]string{
		"prometheus_url":             "https://p.example/",
		"prometheus_token":           "very-secret-token-here",
		"prometheus_basic_auth_user": "scanner",
		"datadog_api_key":            "abcdefghijklmnop",
		"datadog_app_key":            "DD_app_secret_key_blob",
		"datadog_site":               "us3.datadoghq.com",
		"aws_access_key_id":          "AKIAIOSFODNN7EXAMPLE",
		"aws_secret_access_key":      "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		"aws_region":                 "us-east-1",
		"gcp_service_account_json":   `{"private_key":"VERY-SENSITIVE-KEY-BLOB"}`,
		"gcp_project_id":             "my-gcp-project",
		"azure_tenant_id":            "tid",
		"azure_client_id":            "cid",
		"azure_client_secret":        "az_secret_blob_with_padding",
		"azure_subscription_id":      "sub",
		"azure_resource_uri":         "/subscriptions/sub/...",
		"azure_rate_per_series":      "0.15",
		"mimir_url":                  "https://mimir.example/",
		"mimir_tenant_id":            "tenant-sensitive",
		"mimir_token":                "mimir_token_secret",
		"tempo_url":                  "https://tempo.example/",
		"tempo_tenant_id":            "tempo-tenant-sensitive",
		"tempo_token":                "tempo_token_secret",
		"tempo_basic_auth":           "tempo_user:tempo_pass",
		"tempo_span_attr_guard":      "1",
		"signoz_url":                 "https://signoz.example/",
		"signoz_api_key":             "signoz_key_secret",
		"otel_backend":               "mimir",
	}

	for _, p := range []string{"prometheus", "datadog", "cloudwatch", "gcp", "azure", "mimir", "tempo", "signoz", "otel"} {
		c := IntegrationConfigResponse{Provider: p}
		populateLcflResponse(&c, p, cfg)
		switch p {
		case "prometheus":
			if c.PromURL == "" || c.PromTokenMask == "" {
				t.Errorf("prometheus: expected PromURL + PromTokenMask, got %+v", c)
			}
			if c.PromTokenMask == cfg["prometheus_token"] {
				t.Errorf("prometheus: token NOT masked (%q == raw)", c.PromTokenMask)
			}
			if c.PromBasicAuth != "scanner" {
				t.Errorf("prometheus: basic_auth_user should echo unmasked, got %q", c.PromBasicAuth)
			}
		case "datadog":
			if c.DDAPIKeyMask == cfg["datadog_api_key"] || c.DDAppKeyMask == cfg["datadog_app_key"] {
				t.Errorf("datadog: key/app_key NOT masked")
			}
			if c.DDSite != "us3.datadoghq.com" {
				t.Errorf("datadog: site should echo unmasked, got %q", c.DDSite)
			}
		case "cloudwatch":
			if c.AWSAccessKeyID != cfg["aws_access_key_id"] {
				t.Errorf("aws: access_key_id should echo unmasked (per AWS convention), got %q", c.AWSAccessKeyID)
			}
			if c.AWSSecretMask == cfg["aws_secret_access_key"] {
				t.Errorf("aws: secret NOT masked")
			}
			if c.AWSRegion != "us-east-1" {
				t.Errorf("aws: region should echo unmasked, got %q", c.AWSRegion)
			}
		case "gcp":
			if c.GCPServiceMask == cfg["gcp_service_account_json"] {
				t.Errorf("gcp: service_account_json NOT masked")
			}
			if c.GCPProjectID != "my-gcp-project" {
				t.Errorf("gcp: project_id should echo unmasked, got %q", c.GCPProjectID)
			}
		case "azure":
			if c.AzSecretMask == cfg["azure_client_secret"] {
				t.Errorf("azure: client_secret NOT masked")
			}
			if c.AzTenantID == "" || c.AzClientID == "" || c.AzSubID == "" || c.AzResourceURI == "" || c.AzRate != "0.15" {
				t.Errorf("azure: non-secret fields not preserved, got %+v", c)
			}
		case "mimir":
			if c.MimirURL != "https://mimir.example/" {
				t.Errorf("mimir: URL should echo unmasked, got %q", c.MimirURL)
			}
			if c.MimirTenantMask == cfg["mimir_tenant_id"] || c.MimirTokenMask == cfg["mimir_token"] {
				t.Errorf("mimir: tenant/token NOT masked")
			}
		case "tempo":
			if c.TempoURL != "https://tempo.example/" {
				t.Errorf("tempo: URL should echo unmasked, got %q", c.TempoURL)
			}
			if c.TempoTenantMask == cfg["tempo_tenant_id"] || c.TempoTokenMask == cfg["tempo_token"] || c.TempoBasicMask == cfg["tempo_basic_auth"] {
				t.Errorf("tempo: tenant/token/basic auth NOT masked")
			}
			if !c.TempoSpanAttrGuard {
				t.Errorf("tempo: span attr guard should echo as enabled")
			}
		case "signoz":
			if c.SignozURL != "https://signoz.example/" {
				t.Errorf("signoz: URL should echo unmasked, got %q", c.SignozURL)
			}
			if c.SignozAPIKeyMask == cfg["signoz_api_key"] {
				t.Errorf("signoz: API key NOT masked")
			}
		case "otel":
			if c.OTelBackend != "mimir" {
				t.Errorf("otel: backend should echo as mimir, got %q", c.OTelBackend)
			}
			if c.MimirURL != "https://mimir.example/" {
				t.Errorf("otel: selected backend URL should echo, got %q", c.MimirURL)
			}
			if c.MimirTenantMask == cfg["mimir_tenant_id"] || c.MimirTokenMask == cfg["mimir_token"] {
				t.Errorf("otel: selected backend tenant/token NOT masked")
			}
		}
	}
}

func TestLcflProviderEnvVarsPrometheusToken(t *testing.T) {
	cfg := map[string]string{
		"prometheus_url":   "https://prom.example/",
		"prometheus_token": "bearer-tok",
	}
	got := LcflProviderEnvVars("prometheus", cfg)
	if got["MG_PROM_ENABLED"] != "1" {
		t.Errorf("MG_PROM_ENABLED missing: %v", got)
	}
	if got["MG_PROM_URL"] != "https://prom.example/" {
		t.Errorf("MG_PROM_URL mismatch: %v", got)
	}
	if got["MG_PROM_TOKEN"] != "bearer-tok" {
		t.Errorf("MG_PROM_TOKEN missing: %v", got)
	}
	if _, ok := got["MG_PROM_BASIC_AUTH"]; ok {
		t.Errorf("MG_PROM_BASIC_AUTH must be absent when token is used: %v", got)
	}
}

func TestLcflProviderEnvVarsPrometheusBasic(t *testing.T) {
	cfg := map[string]string{
		"prometheus_url":             "https://prom.example/",
		"prometheus_basic_auth_user": "u",
		"prometheus_basic_auth_pass": "p",
	}
	got := LcflProviderEnvVars("prometheus", cfg)
	if got["MG_PROM_BASIC_AUTH"] != "u:p" {
		t.Errorf("MG_PROM_BASIC_AUTH wrong: %q", got["MG_PROM_BASIC_AUTH"])
	}
}

func TestLcflProviderEnvVarsDataDog(t *testing.T) {
	cfg := map[string]string{
		"datadog_api_key": "ak",
		"datadog_app_key": "appk",
		"datadog_site":    "datadoghq.eu",
	}
	got := LcflProviderEnvVars("datadog", cfg)
	if got["MG_DD_ENABLED"] != "1" {
		t.Errorf("MG_DD_ENABLED missing")
	}
	if got["MG_DD_API_KEY"] != "ak" || got["MG_DD_APP_KEY"] != "appk" || got["MG_DD_SITE"] != "datadoghq.eu" {
		t.Errorf("datadog env vars wrong: %+v", got)
	}
}

func TestLcflProviderEnvVarsCloudWatch(t *testing.T) {
	cfg := map[string]string{
		"aws_access_key_id":     "AKIA",
		"aws_secret_access_key": "secret",
		"aws_session_token":     "session",
		"aws_region":            "eu-west-1",
	}
	got := LcflProviderEnvVars("cloudwatch", cfg)
	if got["MG_AWS_ENABLED"] != "1" {
		t.Errorf("MG_AWS_ENABLED missing")
	}
	if got["AWS_ACCESS_KEY_ID"] != "AKIA" || got["AWS_SECRET_ACCESS_KEY"] != "secret" {
		t.Errorf("aws creds wrong: %+v", got)
	}
	if got["AWS_SESSION_TOKEN"] != "session" {
		t.Errorf("session token missing")
	}
	if got["MG_AWS_REGION"] != "eu-west-1" {
		t.Errorf("region wrong")
	}
}

func TestLcflProviderEnvVarsGCP(t *testing.T) {
	cfg := map[string]string{
		"gcp_service_account_json": `{"type":"sa"}`,
		"gcp_project_id":           "my-proj",
	}
	got := LcflProviderEnvVars("gcp", cfg)
	if got["MG_GCP_ENABLED"] != "1" {
		t.Errorf("MG_GCP_ENABLED missing")
	}
	if got["MG_GCP_SA_JSON"] != `{"type":"sa"}` {
		t.Errorf("MG_GCP_SA_JSON missing or mismatched: %q", got["MG_GCP_SA_JSON"])
	}
	if got["MG_GCP_PROJECT_ID"] != "my-proj" {
		t.Errorf("project_id missing")
	}
}

func TestLcflProviderEnvVarsAzure(t *testing.T) {
	cfg := map[string]string{
		"azure_tenant_id":       "t",
		"azure_client_id":       "c",
		"azure_client_secret":   "s",
		"azure_subscription_id": "sub",
		"azure_resource_uri":    "/subscriptions/sub/...",
		"azure_rate_per_series": "0.1",
	}
	got := LcflProviderEnvVars("azure", cfg)
	if got["MG_AZ_ENABLED"] != "1" {
		t.Errorf("MG_AZ_ENABLED missing")
	}
	want := map[string]string{
		"AZURE_TENANT_ID":       "t",
		"AZURE_CLIENT_ID":       "c",
		"AZURE_CLIENT_SECRET":   "s",
		"AZURE_SUBSCRIPTION_ID": "sub",
		"MG_AZ_RESOURCE_URI":    "/subscriptions/sub/...",
		"MG_AZ_RATE":            "0.1",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("azure %s = %q; want %q", k, got[k], v)
		}
	}
}

func TestLcflProviderEnvVarsMimir(t *testing.T) {
	cfg := map[string]string{
		"mimir_url":       "https://mimir.example/",
		"mimir_tenant_id": "tenant-7",
		"mimir_token":     "mimir-token",
	}
	got := LcflProviderEnvVars("mimir", cfg)
	want := map[string]string{
		"MG_MIMIR_ENABLED":   "1",
		"MG_MIMIR_URL":       "https://mimir.example/",
		"MG_MIMIR_TENANT_ID": "tenant-7",
		"MG_MIMIR_TOKEN":     "mimir-token",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("mimir %s = %q; want %q", k, got[k], v)
		}
	}
}

func TestLcflProviderEnvVarsTempoSpanAttrGuardConditional(t *testing.T) {
	cfg := map[string]string{
		"tempo_url":        "https://tempo.example/",
		"tempo_tenant_id":  "tenant-t",
		"tempo_basic_auth": "u:p",
	}
	got := LcflProviderEnvVars("tempo", cfg)
	want := map[string]string{
		"MG_TEMPO_ENABLED":    "1",
		"MG_TEMPO_URL":        "https://tempo.example/",
		"MG_TEMPO_TENANT_ID":  "tenant-t",
		"MG_TEMPO_BASIC_AUTH": "u:p",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("tempo %s = %q; want %q", k, got[k], v)
		}
	}
	if _, ok := got["MG_TEMPO_SPAN_ATTR_GUARD"]; ok {
		t.Fatalf("tempo span attr guard must not emit unless admin explicitly enabled it: %+v", got)
	}

	cfg["tempo_span_attr_guard"] = "1"
	guarded := LcflProviderEnvVars("tempo", cfg)
	if guarded["MG_TEMPO_SPAN_ATTR_GUARD"] != "1" {
		t.Fatalf("tempo span attr guard missing after explicit opt-in: %+v", guarded)
	}
}

func TestLcflProviderEnvVarsTempoToken(t *testing.T) {
	cfg := map[string]string{
		"tempo_url":   "https://tempo.example/",
		"tempo_token": "tempo-token",
	}
	got := LcflProviderEnvVars("tempo", cfg)
	if got["MG_TEMPO_ENABLED"] != "1" || got["MG_TEMPO_URL"] != "https://tempo.example/" {
		t.Errorf("tempo base env vars wrong: %+v", got)
	}
	if got["MG_TEMPO_TOKEN"] != "tempo-token" {
		t.Errorf("tempo token missing: %+v", got)
	}
	if _, ok := got["MG_TEMPO_BASIC_AUTH"]; ok {
		t.Errorf("tempo basic auth must be absent when token is used: %+v", got)
	}
}

func TestLcflProviderEnvVarsSignoz(t *testing.T) {
	cfg := map[string]string{
		"signoz_url":     "https://signoz.example/",
		"signoz_api_key": "signoz-key",
	}
	got := LcflProviderEnvVars("signoz", cfg)
	want := map[string]string{
		"MG_SIGNOZ_ENABLED": "1",
		"MG_SIGNOZ_URL":     "https://signoz.example/",
		"MG_SIGNOZ_API_KEY": "signoz-key",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("signoz %s = %q; want %q", k, got[k], v)
		}
	}
}

func TestLcflProviderEnvVarsOTelMimir(t *testing.T) {
	cfg := map[string]string{
		"otel_backend":    "mimir",
		"mimir_url":       "https://mimir.example/",
		"mimir_tenant_id": "tenant-otel",
		"mimir_token":     "mimir-token",
	}
	got := LcflProviderEnvVars("otel", cfg)
	want := map[string]string{
		"MG_OTEL_BACKEND":    "mimir",
		"MG_MIMIR_ENABLED":   "1",
		"MG_MIMIR_URL":       "https://mimir.example/",
		"MG_MIMIR_TENANT_ID": "tenant-otel",
		"MG_MIMIR_TOKEN":     "mimir-token",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("otel/mimir %s = %q; want %q", k, got[k], v)
		}
	}
}

func TestLcflProviderEnvVarsOTelRequiresBackendGateVars(t *testing.T) {
	for _, cfg := range []map[string]string{
		{"otel_backend": "mimir"},
		{"otel_backend": "tempo"},
		{"otel_backend": "signoz", "signoz_url": "https://signoz.example/"},
		{"otel_backend": "prometheus"},
	} {
		got := LcflProviderEnvVars("otel", cfg)
		if len(got) != 0 {
			t.Errorf("otel row with incomplete backend config emitted env vars: cfg=%+v got=%+v", cfg, got)
		}
	}
}

func TestLcflProviderEnvVarsEmptyOnMissingCreds(t *testing.T) {
	// Each provider should yield an empty map when credentials are
	// missing — the scanner stamps NOT_QUERIED rather than crashing.
	for _, p := range []string{"prometheus", "datadog", "cloudwatch", "gcp", "azure", "mimir", "tempo", "signoz", "otel"} {
		got := LcflProviderEnvVars(p, map[string]string{})
		if len(got) != 0 {
			t.Errorf("LcflProviderEnvVars(%q, empty) = %+v; want empty", p, got)
		}
	}
}

func TestLcflProviderEnvVarsUnknownProvider(t *testing.T) {
	if got := LcflProviderEnvVars("jira", map[string]string{"jira_email": "a@b.c"}); len(got) != 0 {
		t.Errorf("jira is not an LCFL provider; expected empty, got %+v", got)
	}
}

// ── LcflEnv handler tests (Wave-3 scanner-fetch loop) ────────────────────

// lcflEnvRow is one mocked integration_configs row (enabled provider +
// its encrypted config blob).
type lcflEnvRow struct {
	provider string
	encCfg   []byte
}

// lcflEnvRows is a minimal pgx.Rows over a fixed slice, enough to drive
// IntegrationsHandler.LcflEnv (which only calls Next/Scan/Err/Close).
type lcflEnvRows struct {
	rows []lcflEnvRow
	i    int
}

func (r *lcflEnvRows) Close()                                       {}
func (r *lcflEnvRows) Err() error                                   { return nil }
func (r *lcflEnvRows) CommandTag() pgconn.CommandTag                { return pgconn.CommandTag{} }
func (r *lcflEnvRows) FieldDescriptions() []pgconn.FieldDescription { return nil }
func (r *lcflEnvRows) Next() bool                                   { r.i++; return r.i <= len(r.rows) }
func (r *lcflEnvRows) Scan(dest ...any) error {
	row := r.rows[r.i-1]
	*(dest[0].(*string)) = row.provider
	*(dest[1].(*[]byte)) = row.encCfg
	return nil
}
func (r *lcflEnvRows) Values() ([]any, error) { return nil, nil }
func (r *lcflEnvRows) RawValues() [][]byte    { return nil }
func (r *lcflEnvRows) Conn() *pgx.Conn        { return nil }

// lcflEnvDB is a DB whose Query returns the fixed rows; the other methods
// are unused by LcflEnv.
type lcflEnvDB struct {
	rows        *lcflEnvRows
	lastSQL     string
	lastArgs    []any
	queryCalled bool
}

func (d *lcflEnvDB) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return pgconn.CommandTag{}, nil
}
func (d *lcflEnvDB) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	d.queryCalled = true
	d.lastSQL = sql
	d.lastArgs = append([]any(nil), args...)
	return d.rows, nil
}
func (d *lcflEnvDB) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row { return nil }
func (d *lcflEnvDB) Begin(ctx context.Context) (pgx.Tx, error)                     { return nil, nil }

func newLcflTestCrypto(t *testing.T) *crypto.Crypto {
	t.Helper()
	cr, err := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x44}, 32)}, "v1")
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}
	return cr
}

func encLcflCfg(t *testing.T, cr *crypto.Crypto, m map[string]string) []byte {
	t.Helper()
	raw, _ := json.Marshal(m)
	enc, err := encodeConfig(cr, raw)
	if err != nil {
		t.Fatalf("encodeConfig: %v", err)
	}
	return enc
}

// TestLcflEnvHandler proves the handler merges the env-var maps for every
// ENABLED LCFL provider, skips non-LCFL rows (slack), and masks nothing in
// the env payload (the scanner needs cleartext to authenticate).
func TestLcflEnvHandler(t *testing.T) {
	cr := newLcflTestCrypto(t)
	db := &lcflEnvDB{rows: &lcflEnvRows{rows: []lcflEnvRow{
		{provider: "prometheus", encCfg: encLcflCfg(t, cr, map[string]string{
			"prometheus_url":   "https://prom.acme.io",
			"prometheus_token": "secret-token",
		})},
		{provider: "datadog", encCfg: encLcflCfg(t, cr, map[string]string{
			"datadog_api_key": "dd-api",
			"datadog_app_key": "dd-app",
			"datadog_site":    "datadoghq.eu",
		})},
		{provider: "mimir", encCfg: encLcflCfg(t, cr, map[string]string{
			"mimir_url":       "https://mimir.acme.io",
			"mimir_tenant_id": "tenant-a",
			"mimir_token":     "mimir-secret",
		})},
		{provider: "tempo", encCfg: encLcflCfg(t, cr, map[string]string{
			"tempo_url":             "https://tempo.acme.io",
			"tempo_tenant_id":       "tenant-t",
			"tempo_token":           "tempo-secret",
			"tempo_span_attr_guard": "1",
		})},
		{provider: "signoz", encCfg: encLcflCfg(t, cr, map[string]string{
			"signoz_url":     "https://signoz.acme.io",
			"signoz_api_key": "signoz-secret",
		})},
		// Non-LCFL provider must be ignored even though it is enabled.
		{provider: "slack", encCfg: encLcflCfg(t, cr, map[string]string{
			"webhook_url": "https://hooks.slack.com/xxx",
		})},
	}}}
	h := NewIntegrationsHandler(db, slog.Default(), cr)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations/lcfl/env", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_test"))
	rec := httptest.NewRecorder()
	h.LcflEnv(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	var resp LcflEnvResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v (body: %s)", err, rec.Body.String())
	}
	want := map[string]string{
		"MG_PROM_ENABLED":          "1",
		"MG_PROM_URL":              "https://prom.acme.io",
		"MG_PROM_TOKEN":            "secret-token",
		"MG_DD_ENABLED":            "1",
		"MG_DD_API_KEY":            "dd-api",
		"MG_DD_APP_KEY":            "dd-app",
		"MG_DD_SITE":               "datadoghq.eu",
		"MG_MIMIR_ENABLED":         "1",
		"MG_MIMIR_URL":             "https://mimir.acme.io",
		"MG_MIMIR_TENANT_ID":       "tenant-a",
		"MG_MIMIR_TOKEN":           "mimir-secret",
		"MG_TEMPO_ENABLED":         "1",
		"MG_TEMPO_URL":             "https://tempo.acme.io",
		"MG_TEMPO_TENANT_ID":       "tenant-t",
		"MG_TEMPO_TOKEN":           "tempo-secret",
		"MG_TEMPO_SPAN_ATTR_GUARD": "1",
		"MG_SIGNOZ_ENABLED":        "1",
		"MG_SIGNOZ_URL":            "https://signoz.acme.io",
		"MG_SIGNOZ_API_KEY":        "signoz-secret",
	}
	for k, v := range want {
		if resp.Env[k] != v {
			t.Errorf("env[%q]: got %q want %q", k, resp.Env[k], v)
		}
	}
	// Slack must contribute nothing — no webhook or slack-shaped key.
	for k := range resp.Env {
		if strings.Contains(strings.ToLower(k), "slack") || strings.Contains(strings.ToLower(k), "webhook") {
			t.Errorf("non-LCFL provider leaked into env: %q", k)
		}
	}
}

func TestLcflEnvHandlerIncludesOTelBackendRouter(t *testing.T) {
	cr := newLcflTestCrypto(t)
	db := &lcflEnvDB{rows: &lcflEnvRows{rows: []lcflEnvRow{
		{provider: "otel", encCfg: encLcflCfg(t, cr, map[string]string{
			"otel_backend":          "tempo",
			"tempo_url":             "https://tempo.otel.acme.io",
			"tempo_basic_auth":      "otel-user:otel-pass",
			"tempo_span_attr_guard": "1",
		})},
	}}}
	h := NewIntegrationsHandler(db, slog.Default(), cr)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations/lcfl/env", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_test"))
	rec := httptest.NewRecorder()
	h.LcflEnv(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	var resp LcflEnvResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v (body: %s)", err, rec.Body.String())
	}
	want := map[string]string{
		"MG_OTEL_BACKEND":          "tempo",
		"MG_TEMPO_ENABLED":         "1",
		"MG_TEMPO_URL":             "https://tempo.otel.acme.io",
		"MG_TEMPO_BASIC_AUTH":      "otel-user:otel-pass",
		"MG_TEMPO_SPAN_ATTR_GUARD": "1",
	}
	for k, v := range want {
		if resp.Env[k] != v {
			t.Errorf("env[%q]: got %q want %q", k, resp.Env[k], v)
		}
	}
}

// TestLcflEnvHandlerScopesTheCredentialQuery pins the abuse-control shape of
// the secret-bearing endpoint: credentials are selected only for the org in the
// authenticated context and only for enabled integrations.
func TestLcflEnvHandlerScopesTheCredentialQuery(t *testing.T) {
	db := &lcflEnvDB{rows: &lcflEnvRows{}}
	h := NewIntegrationsHandler(db, slog.Default(), newLcflTestCrypto(t))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations/lcfl/env", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_scope"))
	rec := httptest.NewRecorder()
	h.LcflEnv(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	if !db.queryCalled {
		t.Fatal("expected LcflEnv to issue the scoped integration_configs query")
	}
	if !strings.Contains(db.lastSQL, "WHERE org_id = $1 AND enabled = true") {
		t.Fatalf("LCFL env query must be org-scoped and enabled-only; got SQL: %s", db.lastSQL)
	}
	if len(db.lastArgs) != 1 || db.lastArgs[0] != "org_scope" {
		t.Fatalf("LCFL env query args = %#v; want only authenticated org_id", db.lastArgs)
	}
}

// TestLcflEnvSkipsBadCiphertext proves a corrupted/wrong-DEK config row fails
// closed: it contributes no scanner env vars instead of falling back to a
// plaintext secret source or returning partial garbage.
func TestLcflEnvSkipsBadCiphertext(t *testing.T) {
	db := &lcflEnvDB{rows: &lcflEnvRows{rows: []lcflEnvRow{
		{provider: "datadog", encCfg: []byte("not-a-valid-envelope")},
	}}}
	h := NewIntegrationsHandler(db, slog.Default(), newLcflTestCrypto(t))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations/lcfl/env", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_test"))
	rec := httptest.NewRecorder()
	h.LcflEnv(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	var resp LcflEnvResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal: %v (body: %s)", err, rec.Body.String())
	}
	if len(resp.Env) != 0 {
		t.Fatalf("bad LCFL ciphertext should not emit env vars, got %+v", resp.Env)
	}
}

// TestLcflEnvUnauthorizedWithoutOrg pins the 401 path when no org is in
// context (LicenseAuth normally guarantees one).
func TestLcflEnvUnauthorizedWithoutOrg(t *testing.T) {
	db := &lcflEnvDB{rows: &lcflEnvRows{}}
	h := NewIntegrationsHandler(db, slog.Default(), newLcflTestCrypto(t))
	req := httptest.NewRequest(http.MethodGet, "/api/v1/integrations/lcfl/env", nil)
	rec := httptest.NewRecorder()
	h.LcflEnv(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: got %d want 401 (body: %s)", rec.Code, rec.Body.String())
	}
	if db.queryCalled {
		t.Fatal("missing org context must fail before any integration_configs query")
	}
}

// TestLcflEnvRouteNoConflict proves the new static `/integrations/lcfl/env`
// route coexists with the param `/integrations/{provider}/last` sibling on
// a chi router without a registration panic, and that GET .../lcfl/env
// dispatches to LcflEnv (not the {provider} param route).
func TestLcflEnvRouteNoConflict(t *testing.T) {
	defer func() {
		if rec := recover(); rec != nil {
			t.Fatalf("chi route registration panicked (sibling conflict): %v", rec)
		}
	}()
	cr := newLcflTestCrypto(t)
	h := NewIntegrationsHandler(&lcflEnvDB{rows: &lcflEnvRows{}}, slog.Default(), cr)

	r := chi.NewRouter()
	r.Get("/integrations", h.List)
	r.Put("/integrations/{provider}", h.Toggle)
	r.Post("/integrations/{provider}/test", h.Test)
	r.Get("/integrations/{provider}/last", h.Last)
	r.Get("/integrations/lcfl/env", h.LcflEnv)

	req := httptest.NewRequest(http.MethodGet, "/integrations/lcfl/env", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_test"))
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /integrations/lcfl/env routed wrong: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
}
