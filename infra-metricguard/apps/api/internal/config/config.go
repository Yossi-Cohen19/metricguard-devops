package config

import (
	"encoding/base64"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strings"
)

// Config holds all application configuration, sourced from environment variables.
type Config struct {
	Port      string
	DBHost    string
	DBPort    string
	DBName    string
	DBUser    string
	DBPass    string
	DBSSLMode string

	// Stripe
	StripeSecretKey     string
	StripeWebhookSecret string
	StripePriceID       string
	StripePortalEnabled bool
	// G2-Issue-13: pre-S30 ConstructEventWithOptions was called with
	// IgnoreAPIVersionMismatch: true (hard-coded), which silently null'd
	// any field Stripe might rename in a future API version. Now an
	// env-gated knob defaulting to false (safe). Operators flip to
	// "1"/"true" only during a coordinated Stripe API version migration
	// when the Dashboard endpoint is temporarily on a different version
	// than stripe-go's pinned version.
	StripeIgnoreAPIVersionMismatch bool

	// Credit bundle price IDs (one-time payments, set up in Stripe Dashboard).
	// Display prices live in the frontend pricing source (src/lib/pricing.ts);
	// the Stripe products must be configured to match these dollar amounts.
	StripeCreditPrice1  string // 1  credit  = $50
	StripeCreditPrice5  string // 5  credits = $200
	StripeCreditPrice10 string // 10 credits = $400
	StripeCreditPrice25 string // 25 credits = $800
	StripeCreditPrice50 string // 50 credits = $1500 (re-priced 2026-06-09 from $1600; the env STRIPE_CREDIT_PRICE_50 must be re-pointed to a Stripe price object of $1,500.00 USD before the frontend reaches prod, otherwise checkout will charge the old $1,600 while the marketing surface displays $1,500)

	// rank=40: configured cents per bundle, cross-checked against Stripe's
	// AmountTotal in handleCreditPurchase. A mismatch logs ERROR + flags the
	// credit_purchases row verified=false + skips the wallet UPDATE, so a
	// mis-billed customer never lands in the wallet for free. Sourced from
	// STRIPE_CREDIT_CENTS_{1,5,10,25,50}. Zero (env unset) means "no check"
	// — back-compat for dev/staging stacks that haven't set the cents yet.
	StripeCreditCents1  int
	StripeCreditCents5  int
	StripeCreditCents10 int
	StripeCreditCents25 int
	StripeCreditCents50 int

	// Integrations
	JiraBaseURL  string
	JiraEmail    string
	JiraToken    string
	JiraProject  string
	SlackWebhook string

	// Clerk
	ClerkSecretKey     string
	ClerkWebhookSecret string // Svix signing secret for /orgs/provision (whsec_…)
	ClerkTestModeAllow bool   // accept test-mode payloads (test orgs / dev only)

	// Internal shared secret used by the frontend Next.js proxy to call
	// /orgs/self-provision. Server-to-server only — never reaches the
	// browser. Required in non-dev environments alongside Clerk webhook.
	InternalProvisionToken string

	// Deployment environment (dev|staging|production). Drives strict
	// refuse-to-start gates on Clerk-related secrets in non-dev.
	Env string

	// JWT signing — Ed25519 PEM-encoded PKCS#8 private key.
	// Set via MG_JWT_PRIVATE_KEY_PEM. If empty, the server generates an
	// ephemeral dev keypair at startup and logs the matching public key.
	JWTPrivateKeyPEM string

	// Envelope crypto for recoverable secrets at rest (B-1): license JWTs and
	// per-tenant integration secrets. CryptoDEK is a base64-encoded 32-byte
	// AES-256 data key, ESO-synced from AWS Secrets Manager (itself
	// KMS-encrypted at rest). CryptoDEKID stamps each envelope so a future key
	// rotation can keep older keys loaded to decrypt historical rows. Mandatory
	// in non-dev; dev falls back to an ephemeral key.
	CryptoDEK   string
	CryptoDEKID string

	// RLS request-role credentials (B-2). When set, tenant request handlers
	// connect as this non-BYPASSRLS role with SET LOCAL app.org_id so the DB
	// enforces tenant isolation (row-level security). Empty ⇒ RLS scoping is
	// inert and handlers use the master pool. Host/port/dbname/sslmode are
	// shared with the master DSN.
	AppDBUser     string
	AppDBPassword string

	// RequireRLS gates strict tenant-isolation enforcement (B-2 / INFRA-004).
	// When set (MG_REQUIRE_RLS) in a non-dev environment the server refuses to
	// start unless the RLS request role (AppDBUser) is configured, so a deploy
	// can never silently fall back to the BYPASSRLS master pool for tenant
	// handlers once migration 020d has landed. Default off so staging can ship
	// the scoped-DB wiring (inert) before the role + 020d exist.
	RequireRLS bool

	// App
	FrontendURL string
	AdminUserID string
	// AdminAPISecret is the shared secret the frontend Next.js proxy
	// injects as the X-Admin-Secret header so AdminGuard can verify it
	// alongside ADMIN_USER_ID. The user id alone is a knowable Clerk
	// identifier; the secret (server-to-server only, never browser-visible)
	// stops a direct public-API call from reaching /api/v1/admin/*.
	// Required in non-dev. Mirrors MG_INTERNAL_PROVISION_TOKEN.
	AdminAPISecret      string
	FounderSlackWebhook string
}

// Load reads configuration from environment variables.
func Load() (*Config, error) {
	c := &Config{
		Port:      envOrDefault("MG_PORT", "8080"),
		DBHost:    os.Getenv("MG_DB_HOST"),
		DBPort:    envOrDefault("MG_DB_PORT", "5432"),
		DBName:    envOrDefault("MG_DB_NAME", "metricguard"),
		DBUser:    os.Getenv("MG_DB_USER"),
		DBPass:    os.Getenv("MG_DB_PASSWORD"),
		DBSSLMode: envOrDefault("MG_DB_SSLMODE", "require"),

		StripeSecretKey:     os.Getenv("STRIPE_SECRET_KEY"),
		StripeWebhookSecret: os.Getenv("STRIPE_WEBHOOK_SECRET"),
		StripePriceID:       os.Getenv("STRIPE_PRO_PRICE_ID"),
		StripePortalEnabled: os.Getenv("STRIPE_PORTAL_ENABLED") == "true",
		StripeIgnoreAPIVersionMismatch: os.Getenv("STRIPE_IGNORE_API_VERSION_MISMATCH") == "1" ||
			os.Getenv("STRIPE_IGNORE_API_VERSION_MISMATCH") == "true",

		StripeCreditPrice1:  os.Getenv("STRIPE_CREDIT_PRICE_1"),
		StripeCreditPrice5:  os.Getenv("STRIPE_CREDIT_PRICE_5"),
		StripeCreditPrice10: os.Getenv("STRIPE_CREDIT_PRICE_10"),
		StripeCreditPrice25: os.Getenv("STRIPE_CREDIT_PRICE_25"),
		StripeCreditPrice50: os.Getenv("STRIPE_CREDIT_PRICE_50"),

		StripeCreditCents1:  envInt("STRIPE_CREDIT_CENTS_1"),
		StripeCreditCents5:  envInt("STRIPE_CREDIT_CENTS_5"),
		StripeCreditCents10: envInt("STRIPE_CREDIT_CENTS_10"),
		StripeCreditCents25: envInt("STRIPE_CREDIT_CENTS_25"),
		StripeCreditCents50: envInt("STRIPE_CREDIT_CENTS_50"),

		JiraBaseURL:  os.Getenv("JIRA_BASE_URL"),
		JiraEmail:    os.Getenv("JIRA_EMAIL"),
		JiraToken:    os.Getenv("JIRA_API_TOKEN"),
		JiraProject:  envOrDefault("JIRA_PROJECT_KEY", "MG"),
		SlackWebhook: os.Getenv("SLACK_WEBHOOK_URL"),

		ClerkSecretKey:         os.Getenv("CLERK_SECRET_KEY"),
		ClerkWebhookSecret:     os.Getenv("CLERK_WEBHOOK_SECRET"),
		ClerkTestModeAllow:     os.Getenv("CLERK_TEST_MODE_ALLOW") == "1",
		InternalProvisionToken: os.Getenv("MG_INTERNAL_PROVISION_TOKEN"),
		Env:                    envOrDefault("MG_ENV", "dev"),

		JWTPrivateKeyPEM: os.Getenv("MG_JWT_PRIVATE_KEY_PEM"),

		CryptoDEK:   os.Getenv("MG_CRYPTO_DEK"),
		CryptoDEKID: envOrDefault("MG_CRYPTO_DEK_ID", "v1"),

		AppDBUser:     os.Getenv("MG_DB_APP_USER"),
		AppDBPassword: os.Getenv("MG_DB_APP_PASSWORD"),
		RequireRLS:    os.Getenv("MG_REQUIRE_RLS") == "1" || os.Getenv("MG_REQUIRE_RLS") == "true",

		FrontendURL:         envOrDefault("FRONTEND_URL", "http://dashboard.metricguard.local"),
		AdminUserID:         os.Getenv("ADMIN_USER_ID"),
		AdminAPISecret:      os.Getenv("ADMIN_API_SECRET"),
		FounderSlackWebhook: os.Getenv("FOUNDER_SLACK_WEBHOOK_URL"),
	}

	if c.DBHost == "" {
		return nil, fmt.Errorf("MG_DB_HOST is required")
	}
	if c.DBUser == "" {
		return nil, fmt.Errorf("MG_DB_USER is required")
	}

	return c, nil
}

// DSN returns the PostgreSQL connection string.
func (c *Config) DSN() string {
	return fmt.Sprintf(
		"postgres://%s:%s@%s:%s/%s?sslmode=%s",
		c.DBUser, url.QueryEscape(c.DBPass), c.DBHost, c.DBPort, c.DBName, c.DBSSLMode,
	)
}

// AppDSN returns the PostgreSQL connection string for the RLS request role
// (B-2). Only valid when AppDBUser is set.
func (c *Config) AppDSN() string {
	return fmt.Sprintf(
		"postgres://%s:%s@%s:%s/%s?sslmode=%s",
		c.AppDBUser, url.QueryEscape(c.AppDBPassword), c.DBHost, c.DBPort, c.DBName, c.DBSSLMode,
	)
}

// validateClerkWebhookSecret checks the Svix signing-secret shape: a `whsec_`
// prefix and a base64 body that decodes to a usable HMAC key (>= 16 bytes). It
// mirrors decodeSecret in internal/integration/clerk_webhook.go, which strips
// the prefix and base64-decodes the remainder before HMAC verification.
func validateClerkWebhookSecret(secret string) error {
	const prefix = "whsec_"
	if !strings.HasPrefix(secret, prefix) {
		return fmt.Errorf("must start with %q (Svix signing-secret format)", prefix)
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, prefix))
	if err != nil {
		return fmt.Errorf("base64 body after %q does not decode: %w", prefix, err)
	}
	if len(key) < 16 {
		return fmt.Errorf("decoded key too short (%d bytes; need >= 16)", len(key))
	}
	return nil
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// envInt parses an integer env var. Returns 0 if unset, blank, or unparseable
// — callers (CreditBundleCents) treat 0 as "not configured" and fall through
// to the legacy uncrossed path.
func envInt(key string) int {
	v := os.Getenv(key)
	if v == "" {
		return 0
	}
	var n int
	if _, err := fmt.Sscanf(v, "%d", &n); err != nil {
		return 0
	}
	return n
}

// Validate checks required configuration invariants. Returns an error if the
// process should refuse to start. Non-fatal misconfigurations are logged as
// warnings.
//
// Stripe is treated as "configured" if STRIPE_SECRET_KEY OR STRIPE_WEBHOOK_SECRET
// is set. If either is set, ALL Stripe price IDs and the webhook secret must be
// present — partial configuration is the bug we are guarding against.
func (c *Config) Validate(log *slog.Logger) error {
	var errs []string

	if u, err := url.Parse(c.FrontendURL); err != nil || u.Scheme == "" || u.Host == "" {
		errs = append(errs, fmt.Sprintf("FRONTEND_URL invalid (got %q)", c.FrontendURL))
	}

	stripeConfigured := c.StripeSecretKey != "" || c.StripeWebhookSecret != ""
	if stripeConfigured {
		if c.StripeSecretKey == "" {
			errs = append(errs, "STRIPE_SECRET_KEY required when Stripe is configured")
		}
		if c.StripeWebhookSecret == "" {
			errs = append(errs, "STRIPE_WEBHOOK_SECRET required when Stripe is configured")
		}
		if c.StripePriceID == "" {
			errs = append(errs, "STRIPE_PRO_PRICE_ID (Enterprise $999/mo subscription) required when Stripe is configured")
		}
		for _, b := range ValidCreditBundles {
			if c.CreditBundlePriceID(b) == "" {
				errs = append(errs, fmt.Sprintf("STRIPE_CREDIT_PRICE_%d required when Stripe is configured (credit bundle pricing breaks at runtime otherwise)", b))
			}
		}
	} else {
		log.Warn("Stripe not configured — /billing/* endpoints will fail; this is OK for local dev only")
	}

	// Clerk is mandatory outside dev. Without CLERK_SECRET_KEY the
	// outbound metadata sync silently breaks; without
	// CLERK_WEBHOOK_SECRET the /orgs/provision endpoint cannot verify
	// signatures and rejects every webhook with 401. Similarly, the
	// frontend proxy fallback at /orgs/self-provision needs
	// MG_INTERNAL_PROVISION_TOKEN.
	if c.Env != "dev" {
		if c.ClerkSecretKey == "" {
			errs = append(errs, "CLERK_SECRET_KEY required in non-dev environments")
		}
		if c.ClerkWebhookSecret == "" {
			errs = append(errs, "CLERK_WEBHOOK_SECRET required in non-dev environments — /orgs/provision will refuse all traffic without it")
		} else if err := validateClerkWebhookSecret(c.ClerkWebhookSecret); err != nil {
			// A production typo (raw HMAC bytes, truncated secret) passes a
			// bare presence check but silently rejects every real Clerk
			// webhook. Require the Svix `whsec_` shape + a usable key length.
			errs = append(errs, fmt.Sprintf("CLERK_WEBHOOK_SECRET invalid: %v", err))
		}
		if c.InternalProvisionToken == "" {
			errs = append(errs, "MG_INTERNAL_PROVISION_TOKEN required in non-dev environments — frontend self-provision proxy will be rejected without it")
		}
		if c.ClerkTestModeAllow {
			errs = append(errs, "CLERK_TEST_MODE_ALLOW must not be set in non-dev environments — test-mode payloads pollute production data")
		}
	} else {
		if c.ClerkSecretKey == "" {
			log.Warn("CLERK_SECRET_KEY not configured — org provisioning + license metadata sync disabled (dev mode only)")
		}
		if c.ClerkWebhookSecret == "" {
			log.Warn("CLERK_WEBHOOK_SECRET not configured — /orgs/provision will reject all signed webhooks (dev mode only)")
		}
	}
	if c.SlackWebhook == "" {
		log.Warn("SLACK_WEBHOOK_URL not configured — Slack alerts disabled")
	}
	if c.JiraBaseURL == "" || c.JiraToken == "" {
		log.Warn("JIRA_* not configured — Jira auto-create disabled")
	}
	// G1-05: ADMIN_USER_ID is mandatory in non-dev. AdminGuard already
	// fails closed (returns 403 when adminUserID == ""), but a startup
	// warning that nobody reads is functionally equivalent to no
	// validation at all — a misconfigured prod deploy is reachable
	// today. Promote to a refuse-to-start gate.
	if c.Env != "dev" {
		if c.AdminUserID == "" {
			errs = append(errs, "ADMIN_USER_ID required in non-dev environments — /api/v1/admin/* must not be reachable from a mis-configured deploy")
		}
	} else if c.AdminUserID == "" {
		log.Warn("ADMIN_USER_ID not configured — /api/v1/admin/* will return 403 (dev mode only)")
	}
	// P5-ADMIN-001: ADMIN_API_SECRET is the second AdminGuard leg. Without
	// it, /api/v1/admin/* would be gated only by the (knowable) ADMIN_USER_ID
	// header — a direct, Clerk-bypassing call to the public API could read
	// every tenant's data. AdminGuard already fails closed when the secret is
	// empty, but (as with ADMIN_USER_ID, G1-05) a startup warning nobody reads
	// is not a control. Promote to a refuse-to-start gate in non-dev.
	if c.Env != "dev" {
		if c.AdminAPISecret == "" {
			errs = append(errs, "ADMIN_API_SECRET required in non-dev environments — /api/v1/admin/* would otherwise be gated only by a knowable Clerk user id")
		}
	} else if c.AdminAPISecret == "" {
		log.Warn("ADMIN_API_SECRET not configured — /api/v1/admin/* will return 403 (dev mode only)")
	}
	// G2-Issue-5: MG_JWT_PRIVATE_KEY_PEM is mandatory in non-dev.
	// Pre-S30 a deploy that forgot to mount the Ed25519 signing key
	// silently fell back to an ephemeral dev keypair (logged WARN
	// once and forgotten); the resulting Enterprise JWTs were signed
	// by a key the customer's CLI does not embed, so every CI scan
	// for the next 30 days returned "signature invalid" with no
	// breadcrumb for the operator. Same gate shape as the Clerk +
	// ADMIN_USER_ID checks above.
	if c.Env != "dev" {
		if c.JWTPrivateKeyPEM == "" {
			errs = append(errs, "MG_JWT_PRIVATE_KEY_PEM required in non-dev environments — refusing to start with an ephemeral dev keypair that the shipped CLI binary cannot verify")
		}
	}
	// B-1: the envelope data key is mandatory outside dev. Without it the
	// server cannot encrypt license JWTs / integration secrets at rest, and we
	// refuse to start rather than silently fall back to plaintext.
	if c.Env != "dev" {
		if c.CryptoDEK == "" {
			errs = append(errs, "MG_CRYPTO_DEK required in non-dev environments — refusing to start without the data key needed to encrypt license JWTs and integration secrets at rest")
		}
	} else if c.CryptoDEK == "" {
		log.Warn("MG_CRYPTO_DEK not configured — secrets-at-rest crypto will use an ephemeral key (dev mode only; encrypted rows will not survive a restart)")
	}
	if c.FounderSlackWebhook == "" {
		log.Warn("FOUNDER_SLACK_WEBHOOK_URL not configured — founder alerts on signup/upgrade disabled")
	}

	// INFRA-004: when RLS enforcement is required, the non-BYPASSRLS request
	// role must be configured, or tenant handlers silently fall back to the
	// master pool and the database stops enforcing isolation. Default off so
	// the inert scoped-DB wiring can ship before migration 020d + the role
	// exist; staging flips MG_REQUIRE_RLS on once both are in place.
	if c.Env != "dev" && c.RequireRLS && c.AppDBUser == "" {
		errs = append(errs, "MG_DB_APP_USER required when MG_REQUIRE_RLS is set in non-dev environments — refusing to serve tenant traffic on the BYPASSRLS master pool")
	}
	if c.Env != "dev" && c.RequireRLS && c.AppDBPassword == "" {
		errs = append(errs, "MG_DB_APP_PASSWORD required when MG_REQUIRE_RLS is set in non-dev environments — refusing to boot with an incomplete RLS request-role DSN")
	}

	if len(errs) > 0 {
		return fmt.Errorf("config validation failed:\n  - %s", strings.Join(errs, "\n  - "))
	}
	return nil
}

// CreditBundlePriceID returns the Stripe price ID for a bundle size.
// Returns "" if the bundle size is invalid or the price ID is not configured.
func (c *Config) CreditBundlePriceID(bundle int) string {
	switch bundle {
	case 1:
		return c.StripeCreditPrice1
	case 5:
		return c.StripeCreditPrice5
	case 10:
		return c.StripeCreditPrice10
	case 25:
		return c.StripeCreditPrice25
	case 50:
		return c.StripeCreditPrice50
	default:
		return ""
	}
}

// CreditBundleCents returns the configured Stripe AmountTotal (cents) for a
// bundle size, used by handleCreditPurchase to verify cs.AmountTotal against
// the configured per-bundle price (rank=40). Returns 0 when the env var is
// unset — handleCreditPurchase treats that as "no check" so dev/staging
// stacks that haven't backfilled STRIPE_CREDIT_CENTS_{N} still work.
func (c *Config) CreditBundleCents(bundle int) int {
	switch bundle {
	case 1:
		return c.StripeCreditCents1
	case 5:
		return c.StripeCreditCents5
	case 10:
		return c.StripeCreditCents10
	case 25:
		return c.StripeCreditCents25
	case 50:
		return c.StripeCreditCents50
	default:
		return 0
	}
}

// ValidCreditBundles lists all supported bundle sizes.
var ValidCreditBundles = []int{1, 5, 10, 25, 50}
