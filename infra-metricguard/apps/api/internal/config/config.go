package config

import (
	"fmt"
	"net/url"
	"os"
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

	// Credit bundle price IDs (one-time payments, set up in Stripe Dashboard)
	StripeCreditPrice1  string // 1  credit  = $25
	StripeCreditPrice5  string // 5  credits = $100
	StripeCreditPrice10 string // 10 credits = $200
	StripeCreditPrice25 string // 25 credits = $400
	StripeCreditPrice50 string // 50 credits = $800

	// Integrations
	JiraBaseURL  string
	JiraEmail    string
	JiraToken    string
	JiraProject  string
	SlackWebhook string

	// Clerk
	ClerkSecretKey string

	// App
	FrontendURL          string
	AdminUserID          string
	FounderSlackWebhook  string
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

		StripeCreditPrice1:  os.Getenv("STRIPE_CREDIT_PRICE_1"),
		StripeCreditPrice5:  os.Getenv("STRIPE_CREDIT_PRICE_5"),
		StripeCreditPrice10: os.Getenv("STRIPE_CREDIT_PRICE_10"),
		StripeCreditPrice25: os.Getenv("STRIPE_CREDIT_PRICE_25"),
		StripeCreditPrice50: os.Getenv("STRIPE_CREDIT_PRICE_50"),

		JiraBaseURL: os.Getenv("JIRA_BASE_URL"),
		JiraEmail:   os.Getenv("JIRA_EMAIL"),
		JiraToken:   os.Getenv("JIRA_API_TOKEN"),
		JiraProject: envOrDefault("JIRA_PROJECT_KEY", "MG"),
		SlackWebhook: os.Getenv("SLACK_WEBHOOK_URL"),

		ClerkSecretKey: os.Getenv("CLERK_SECRET_KEY"),

		FrontendURL: envOrDefault("FRONTEND_URL", "http://dashboard.metricguard.local"),
		AdminUserID:         os.Getenv("ADMIN_USER_ID"),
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

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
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

// ValidCreditBundles lists all supported bundle sizes.
var ValidCreditBundles = []int{1, 5, 10, 25, 50}
