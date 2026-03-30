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
