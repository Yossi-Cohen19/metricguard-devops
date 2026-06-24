// Sprint 2.2 — Wave-3 Frontend LCFL: Go API tests for LCFL provider
// helpers in integrations.go. Lives in the same package so it can call
// the unexported helpers directly.
package handler

import (
	"strings"
	"testing"
)

func TestIsLcflProvider(t *testing.T) {
	for _, p := range []string{"prometheus", "datadog", "cloudwatch", "gcp", "azure"} {
		if !IsLcflProvider(p) {
			t.Errorf("IsLcflProvider(%q) = false; want true", p)
		}
	}
	for _, p := range []string{"", "jira", "slack", "teams", "PROMETHEUS", "lcfl"} {
		if IsLcflProvider(p) {
			t.Errorf("IsLcflProvider(%q) = true; want false", p)
		}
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
	}

	for _, p := range []string{"prometheus", "datadog", "cloudwatch", "gcp", "azure"} {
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

func TestLcflProviderEnvVarsEmptyOnMissingCreds(t *testing.T) {
	// Each provider should yield an empty map when credentials are
	// missing — the scanner stamps NOT_QUERIED rather than crashing.
	for _, p := range []string{"prometheus", "datadog", "cloudwatch", "gcp", "azure"} {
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
