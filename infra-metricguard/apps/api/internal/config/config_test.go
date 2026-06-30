package config

import (
	"io"
	"log/slog"
	"strings"
	"testing"
)

// TestValidate_RefusesMissingJWTPrivateKeyInNonDev covers G2-Issue-5:
// a deploy that forgets MG_JWT_PRIVATE_KEY_PEM must refuse to start
// rather than silently fall back to an ephemeral dev keypair. Same
// gate shape as the Clerk + ADMIN_USER_ID refuse-to-start checks.
func TestValidate_RefusesMissingJWTPrivateKeyInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.JWTPrivateKeyPEM = ""

	err := c.Validate(silentLogger())
	if err == nil {
		t.Fatal("expected Validate to error when MG_JWT_PRIVATE_KEY_PEM is unset in non-dev; got nil")
	}
	if !strings.Contains(err.Error(), "MG_JWT_PRIVATE_KEY_PEM required in non-dev environments") {
		t.Errorf("expected error to mention MG_JWT_PRIVATE_KEY_PEM gate; got: %v", err)
	}
}

func TestValidate_AcceptsJWTPrivateKeyInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.JWTPrivateKeyPEM = "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n"

	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("Validate failed with a populated JWT key: %v", err)
	}
}

func TestValidate_AllowsMissingJWTPrivateKeyInDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.Env = "dev"
	c.AdminUserID = "" // dev-mode also allows ADMIN_USER_ID empty
	c.AdminAPISecret = ""
	c.ClerkSecretKey = ""
	c.ClerkWebhookSecret = ""
	c.InternalProvisionToken = ""
	c.JWTPrivateKeyPEM = ""

	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("dev-mode Validate must not refuse on missing JWT key; got: %v", err)
	}
}

// P5-ADMIN-001 (pre-launch Phase 5): ADMIN_API_SECRET is the shared
// proxy-secret that AdminGuard verifies alongside ADMIN_USER_ID. Without
// it the public admin API would be gated only by a knowable Clerk user id.
// Same refuse-to-start gate shape as ADMIN_USER_ID / MG_INTERNAL_PROVISION_TOKEN.
func TestValidate_RefusesMissingAdminAPISecretInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.AdminAPISecret = ""

	err := c.Validate(silentLogger())
	if err == nil {
		t.Fatal("expected Validate to error when ADMIN_API_SECRET is unset in non-dev; got nil")
	}
	if !strings.Contains(err.Error(), "ADMIN_API_SECRET required in non-dev environments") {
		t.Errorf("expected error to mention ADMIN_API_SECRET gate; got: %v", err)
	}
}

func TestValidate_AcceptsAdminAPISecretInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.AdminAPISecret = "a-real-high-entropy-admin-secret"

	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("Validate failed with a populated ADMIN_API_SECRET: %v", err)
	}
}

func TestValidate_RefusesMissingCryptoDEKInNonDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.CryptoDEK = ""

	err := c.Validate(silentLogger())
	if err == nil {
		t.Fatal("expected Validate to error when MG_CRYPTO_DEK is unset in non-dev; got nil")
	}
	if !strings.Contains(err.Error(), "MG_CRYPTO_DEK required in non-dev environments") {
		t.Errorf("expected error to mention MG_CRYPTO_DEK gate; got: %v", err)
	}
}

func TestValidate_AllowsMissingCryptoDEKInDev(t *testing.T) {
	c := minimalNonDevConfig()
	c.Env = "dev"
	c.AdminUserID = ""
	c.AdminAPISecret = ""
	c.ClerkSecretKey = ""
	c.ClerkWebhookSecret = ""
	c.InternalProvisionToken = ""
	c.JWTPrivateKeyPEM = ""
	c.CryptoDEK = ""

	if err := c.Validate(silentLogger()); err != nil {
		t.Fatalf("dev-mode Validate must not refuse on missing crypto DEK; got: %v", err)
	}
}

func minimalNonDevConfig() *Config {
	return &Config{
		FrontendURL:            "https://dashboard.example.com",
		Env:                    "production",
		AdminUserID:            "user_admin",
		AdminAPISecret:         "admin-api-secret",
		ClerkSecretKey:         "sk_clerk",
		ClerkWebhookSecret:     "whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", // valid Svix shape: whsec_ + base64(32 bytes)
		InternalProvisionToken: "internal-token",
		JWTPrivateKeyPEM:       "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n",
		CryptoDEK:              "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", // 32 zero bytes, base64
		AppDBPassword:          "app-role-password",
	}
}

func silentLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))
}
