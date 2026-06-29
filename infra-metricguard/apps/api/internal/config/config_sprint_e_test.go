package config

import (
	"strings"
	"testing"
)

// Item 6 (SEC): a production CLERK_WEBHOOK_SECRET that is present but not a
// valid Svix signing secret (raw bytes / truncated) passes the old presence
// check yet silently rejects every real Clerk webhook. Validate must refuse.
func TestValidate_RefusesMalformedClerkWebhookSecretInNonDev(t *testing.T) {
	cases := []struct {
		name   string
		secret string
	}{
		{"no whsec_ prefix", "raw-hmac-bytes-no-prefix"},
		{"prefix but non-base64 body", "whsec_not!base64!!"},
		{"prefix but too short", "whsec_AAAA"}, // decodes to 3 bytes (< 16)
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := minimalNonDevConfig()
			c.ClerkWebhookSecret = tc.secret
			err := c.Validate(silentLogger())
			if err == nil {
				t.Fatalf("expected Validate to refuse malformed webhook secret %q in non-dev; got nil", tc.secret)
			}
			if !strings.Contains(err.Error(), "CLERK_WEBHOOK_SECRET invalid") {
				t.Errorf("expected CLERK_WEBHOOK_SECRET invalid error; got: %v", err)
			}
		})
	}
}

func TestValidate_AcceptsWellFormedClerkWebhookSecret(t *testing.T) {
	c := minimalNonDevConfig() // fixture already carries a valid whsec_ secret
	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("Validate refused a well-formed config: %v", err)
	}
}

func TestValidate_AllowsRawClerkWebhookSecretInDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.Env = "dev"
	c.AdminUserID = ""
	c.ClerkSecretKey = ""
	c.InternalProvisionToken = ""
	c.JWTPrivateKeyPEM = ""
	c.CryptoDEK = ""
	c.ClerkWebhookSecret = "raw-dev-secret" // dev passthrough (decodeSecret tolerates it)
	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("dev-mode Validate must not refuse a raw webhook secret; got: %v", err)
	}
}

// Item 3 / INFRA-004: when MG_REQUIRE_RLS is set in non-dev, the RLS request
// role must be configured, or tenant handlers silently fall back to the
// BYPASSRLS master pool. Default off keeps prior behavior.
func TestValidate_RequireRLSWithoutAppUserRefusesInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.RequireRLS = true
	c.AppDBUser = ""
	err := c.Validate(silentLogger())
	if err == nil {
		t.Fatal("expected Validate to refuse MG_REQUIRE_RLS without MG_DB_APP_USER in non-dev; got nil")
	}
	if !strings.Contains(err.Error(), "MG_DB_APP_USER required when MG_REQUIRE_RLS") {
		t.Errorf("expected MG_DB_APP_USER/MG_REQUIRE_RLS gate error; got: %v", err)
	}
}

func TestValidate_RequireRLSWithoutAppPasswordRefusesInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.RequireRLS = true
	c.AppDBUser = "metricguard_app"
	c.AppDBPassword = ""
	err := c.Validate(silentLogger())
	if err == nil {
		t.Fatal("expected Validate to refuse MG_REQUIRE_RLS without MG_DB_APP_PASSWORD in non-dev; got nil")
	}
	if !strings.Contains(err.Error(), "MG_DB_APP_PASSWORD required when MG_REQUIRE_RLS") {
		t.Errorf("expected MG_DB_APP_PASSWORD/MG_REQUIRE_RLS gate error; got: %v", err)
	}
}

func TestValidate_RequireRLSWithAppUserAndPasswordPasses(t *testing.T) {
	c := minimalNonDevConfig()
	c.RequireRLS = true
	c.AppDBUser = "metricguard_app"
	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("Validate refused RLS-required config with app user/password set: %v", err)
	}
}

func TestValidate_RequireRLSOffIsInertWithoutAppUser(t *testing.T) {
	c := minimalNonDevConfig()
	c.RequireRLS = false
	c.AppDBUser = ""
	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("RLS not required: Validate must not refuse a missing app user; got: %v", err)
	}
}
