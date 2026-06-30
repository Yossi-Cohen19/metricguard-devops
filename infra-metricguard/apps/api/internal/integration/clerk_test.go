package integration

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func captureClerkPatch(t *testing.T) (*ClerkClient, *map[string]any) {
	t.Helper()

	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPatch {
			t.Fatalf("method = %s, want PATCH", r.Method)
		}
		if r.URL.Path != "/organizations/org_test" {
			t.Fatalf("path = %s, want /organizations/org_test", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer sk_test" {
			t.Fatalf("Authorization = %q, want Bearer sk_test", got)
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode patch body: %v", err)
		}
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(srv.Close)

	client := NewClerkClient("sk_test")
	client.baseURL = srv.URL
	return client, &body
}

func metadataMap(t *testing.T, body map[string]any, key string) map[string]any {
	t.Helper()
	raw, ok := body[key]
	if !ok {
		t.Fatalf("%s missing from patch body: %#v", key, body)
	}
	m, ok := raw.(map[string]any)
	if !ok {
		t.Fatalf("%s = %#v, want object", key, raw)
	}
	return m
}

func TestGetOrgMetadataReadsPrivateAndPublicMetadata(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Fatalf("method = %s, want GET", r.Method)
		}
		if r.URL.Path != "/organizations/org_test" {
			t.Fatalf("path = %s, want /organizations/org_test", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer sk_test" {
			t.Fatalf("Authorization = %q, want Bearer sk_test", got)
		}
		_, _ = w.Write([]byte(`{
			"public_metadata": {"tier": "credits"},
			"private_metadata": {"metricguard_license_key": "mg_credits_secret"}
		}`))
	}))
	t.Cleanup(srv.Close)

	client := NewClerkClient("sk_test")
	client.baseURL = srv.URL

	got, err := client.GetOrgMetadata("org_test")
	if err != nil {
		t.Fatalf("GetOrgMetadata: %v", err)
	}
	if got.PublicMetadata["tier"] != "credits" {
		t.Fatalf("public tier = %#v, want credits", got.PublicMetadata["tier"])
	}
	if got.PrivateMetadata["metricguard_license_key"] != "mg_credits_secret" {
		t.Fatalf("private license key = %#v, want raw key", got.PrivateMetadata["metricguard_license_key"])
	}
}

func TestUpdateOrgLicenseKeyStoresRawKeyOnlyInPrivateMetadata(t *testing.T) {
	client, body := captureClerkPatch(t)

	if err := client.UpdateOrgLicenseKey("org_test", "mg_credits_secret"); err != nil {
		t.Fatalf("UpdateOrgLicenseKey: %v", err)
	}

	public := metadataMap(t, *body, "public_metadata")
	if got, exists := public["metricguard_license_key"]; !exists || got != nil {
		t.Fatalf("public metricguard_license_key = %#v (exists=%v), want explicit null", got, exists)
	}
	if got := public["metricguard_license_provisioned"]; got != true {
		t.Fatalf("public metricguard_license_provisioned = %#v, want true", got)
	}

	private := metadataMap(t, *body, "private_metadata")
	if got := private["metricguard_license_key"]; got != "mg_credits_secret" {
		t.Fatalf("private metricguard_license_key = %#v, want raw key", got)
	}
}

func TestUpdateOrgOnUpgradeKeepsTierPublicAndRawKeyPrivate(t *testing.T) {
	client, body := captureClerkPatch(t)

	if err := client.UpdateOrgOnUpgrade("org_test", "enterprise", "cus_123", "mg_ent_secret"); err != nil {
		t.Fatalf("UpdateOrgOnUpgrade: %v", err)
	}

	public := metadataMap(t, *body, "public_metadata")
	if got := public["tier"]; got != "enterprise" {
		t.Fatalf("public tier = %#v, want enterprise", got)
	}
	if got := public["stripe_customer_id"]; got != "cus_123" {
		t.Fatalf("public stripe_customer_id = %#v, want cus_123", got)
	}
	if got, exists := public["metricguard_license_key"]; !exists || got != nil {
		t.Fatalf("public metricguard_license_key = %#v (exists=%v), want explicit null", got, exists)
	}

	private := metadataMap(t, *body, "private_metadata")
	if got := private["metricguard_license_key"]; got != "mg_ent_secret" {
		t.Fatalf("private metricguard_license_key = %#v, want raw key", got)
	}
}
