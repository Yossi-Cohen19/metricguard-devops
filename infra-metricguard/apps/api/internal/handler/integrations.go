package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
)

// IntegrationsHandler manages per-org integration config (Jira auto-create, Slack, etc.).
type IntegrationsHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
	cr  *crypto.Crypto // envelope crypto for integration secrets at rest (B-1)
}

// NewIntegrationsHandler creates a new IntegrationsHandler.
func NewIntegrationsHandler(db *pgxpool.Pool, log *slog.Logger, cr *crypto.Crypto) *IntegrationsHandler {
	return &IntegrationsHandler{db: db, log: log, cr: cr}
}

// IntegrationConfigResponse is returned to the frontend. Sensitive fields
// (full webhook URLs, API tokens) are masked — the frontend only ever needs
// to know that *something* is configured and whether the toggle is on.
type IntegrationConfigResponse struct {
	Provider         string `json:"provider"`
	Enabled          bool   `json:"enabled"`
	MinSeverity      string `json:"min_severity"`
	SlackWebhookMask string `json:"slack_webhook_url_mask,omitempty"`
	JiraBaseURL      string `json:"jira_base_url,omitempty"`
	JiraEmail        string `json:"jira_email,omitempty"`
	JiraTokenMask    string `json:"jira_api_token_mask,omitempty"`
	JiraProjectKey   string `json:"jira_project_key,omitempty"`
}

// validSeverities are the threshold values the UI can request. Order matters:
// these are also the severities at-or-above each level (e.g. "high" → high,
// critical fire). Critical is the safest default.
var severityOrder = []string{"info", "low", "medium", "high", "critical"}

// severityRank returns 0–4 where critical = 4 and info = 0. -1 for unknown.
func severityRank(s string) int {
	for i, v := range severityOrder {
		if v == s {
			return i
		}
	}
	return -1
}

// SeveritiesAtOrAbove returns the list of severities that meet or exceed the
// configured threshold. Used to filter findings before alerting.
func SeveritiesAtOrAbove(threshold string) []string {
	r := severityRank(threshold)
	if r < 0 {
		r = severityRank("critical") // safest fallback
	}
	out := make([]string, 0, len(severityOrder)-r)
	for i := r; i < len(severityOrder); i++ {
		out = append(out, severityOrder[i])
	}
	return out
}

func normalizeMinSeverity(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if severityRank(s) < 0 {
		return "critical"
	}
	return s
}

// maskSecret returns "abc***xyz" style mask for display, or "" for empty input.
func maskSecret(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	if len(s) <= 8 {
		return "***"
	}
	return s[:4] + "…" + s[len(s)-4:]
}

// List returns integration toggle states for the authenticated org.
// GET /api/v1/integrations
func (h *IntegrationsHandler) List(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx,
		`SELECT provider, enabled, COALESCE(config, '{}'::jsonb), config_enc FROM integration_configs WHERE org_id = $1`,
		orgID,
	)
	if err != nil {
		h.log.Error("failed to query integrations", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	configs := []IntegrationConfigResponse{}
	for rows.Next() {
		var (
			provider string
			enabled  bool
			rawCfg   []byte
			encCfg   []byte
		)
		if err := rows.Scan(&provider, &enabled, &rawCfg, &encCfg); err != nil {
			continue
		}
		var cfg map[string]string
		// B-1: dual-read — decrypt config_enc if present, else legacy plaintext.
		_ = json.Unmarshal(decodeConfig(h.cr, encCfg, rawCfg), &cfg)
		c := IntegrationConfigResponse{
			Provider:    provider,
			Enabled:     enabled,
			MinSeverity: normalizeMinSeverity(cfg["min_severity"]),
		}
		if provider == "slack" {
			c.SlackWebhookMask = maskSecret(cfg["webhook_url"])
		}
		if provider == "jira" {
			c.JiraBaseURL = cfg["base_url"]
			c.JiraEmail = cfg["email"]
			c.JiraTokenMask = maskSecret(cfg["api_token"])
			c.JiraProjectKey = cfg["project_key"]
		}
		configs = append(configs, c)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("rows iteration error in integrations List", "error", err)
	}

	writeJSON(w, http.StatusOK, configs)
}

// Toggle enables/disables an integration and (optionally) updates per-tenant
// credentials in the same call. Sensitive fields (slack webhook URL, Jira
// API token) are write-only — the GET response masks them. Sending an empty
// string for a field LEAVES the existing value untouched; sending an explicit
// `null` (omitted in JSON) does the same. To clear a credential, send `""`
// then re-enable.
//
// PUT /api/v1/integrations/{provider}
func (h *IntegrationsHandler) Toggle(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	var req struct {
		Enabled        bool    `json:"enabled"`
		MinSeverity    *string `json:"min_severity,omitempty"`
		WebhookURL     *string `json:"webhook_url,omitempty"`
		JiraBaseURL    *string `json:"jira_base_url,omitempty"`
		JiraEmail      *string `json:"jira_email,omitempty"`
		JiraAPIToken   *string `json:"jira_api_token,omitempty"`
		JiraProjectKey *string `json:"jira_project_key,omitempty"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	provider := chi.URLParam(r, "provider")
	if provider != "jira" && provider != "slack" && provider != "teams" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid provider"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	// Load existing config so we can merge — caller only sends fields
	// they want to change. B-1: dual-read (config_enc preferred).
	var existingRaw, existingEnc []byte
	_ = h.db.QueryRow(ctx,
		`SELECT config, config_enc FROM integration_configs WHERE org_id = $1 AND provider = $2`,
		orgID, provider,
	).Scan(&existingRaw, &existingEnc)
	cfg := map[string]string{}
	_ = json.Unmarshal(decodeConfig(h.cr, existingEnc, existingRaw), &cfg)

	if req.MinSeverity != nil {
		cfg["min_severity"] = normalizeMinSeverity(*req.MinSeverity)
	} else if cfg["min_severity"] == "" {
		cfg["min_severity"] = "critical"
	}

	if provider == "slack" && req.WebhookURL != nil && *req.WebhookURL != "" {
		cfg["webhook_url"] = strings.TrimSpace(*req.WebhookURL)
	}
	if provider == "jira" {
		if req.JiraBaseURL != nil && *req.JiraBaseURL != "" {
			cfg["base_url"] = strings.TrimSpace(*req.JiraBaseURL)
		}
		if req.JiraEmail != nil && *req.JiraEmail != "" {
			cfg["email"] = strings.TrimSpace(*req.JiraEmail)
		}
		if req.JiraAPIToken != nil && *req.JiraAPIToken != "" {
			cfg["api_token"] = strings.TrimSpace(*req.JiraAPIToken)
		}
		if req.JiraProjectKey != nil && *req.JiraProjectKey != "" {
			cfg["project_key"] = strings.TrimSpace(*req.JiraProjectKey)
		}
	}

	// Refuse to enable Slack without a webhook URL — saves a confusing
	// "toggled on but nothing fires" support ticket later. Same for Jira.
	if req.Enabled {
		switch provider {
		case "slack":
			if cfg["webhook_url"] == "" {
				writeJSON(w, http.StatusBadRequest, map[string]string{
					"error": "slack webhook URL is required to enable this integration",
				})
				return
			}
		case "jira":
			if cfg["base_url"] == "" || cfg["email"] == "" || cfg["api_token"] == "" || cfg["project_key"] == "" {
				writeJSON(w, http.StatusBadRequest, map[string]string{
					"error": "jira base_url, email, api_token, and project_key are required to enable this integration",
				})
				return
			}
		}
	}

	mergedCfg, _ := json.Marshal(cfg)

	// B-1: store the secret-bearing config envelope-encrypted; write an empty
	// '{}' to the legacy plaintext config column so no new plaintext secret
	// (Slack webhook URL / Jira API token) lands at rest.
	encCfg, encErr := encodeConfig(h.cr, mergedCfg)
	if encErr != nil {
		h.log.Error("failed to encrypt integration config", "error", encErr, "provider", provider)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
		return
	}

	_, err := h.db.Exec(ctx,
		`INSERT INTO integration_configs (org_id, provider, enabled, config, config_enc, updated_at)
		 VALUES ($1, $2, $3, '{}'::jsonb, $4, NOW())
		 ON CONFLICT (org_id, provider) DO UPDATE SET enabled = $3, config = '{}'::jsonb, config_enc = $4, updated_at = NOW()`,
		orgID, provider, req.Enabled, encCfg,
	)
	if err != nil {
		h.log.Error("failed to toggle integration", "error", err, "provider", provider)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
		return
	}

	h.log.Info("integration toggled", "org_id", orgID, "provider", provider, "enabled", req.Enabled)

	resp := IntegrationConfigResponse{
		Provider:    provider,
		Enabled:     req.Enabled,
		MinSeverity: cfg["min_severity"],
	}
	if provider == "slack" {
		resp.SlackWebhookMask = maskSecret(cfg["webhook_url"])
	}
	if provider == "jira" {
		resp.JiraBaseURL = cfg["base_url"]
		resp.JiraEmail = cfg["email"]
		resp.JiraTokenMask = maskSecret(cfg["api_token"])
		resp.JiraProjectKey = cfg["project_key"]
	}
	writeJSON(w, http.StatusOK, resp)
}

// IsAutoCreateEnabled checks the DB for whether an org has Jira auto-create on.
func IsAutoCreateEnabled(db *pgxpool.Pool, ctx context.Context, orgID string) bool {
	var enabled bool
	err := db.QueryRow(ctx,
		`SELECT enabled FROM integration_configs WHERE org_id = $1 AND provider = 'jira'`,
		orgID,
	).Scan(&enabled)
	if err != nil {
		return false
	}
	return enabled
}

// SlackConfig holds the per-tenant Slack alert configuration. webhookURL
// empty means "fall back to global SLACK_WEBHOOK_URL"; enabled=false means
// suppress entirely (the global env-var fallback is also off in that case).
type SlackConfig struct {
	Enabled     bool
	WebhookURL  string
	MinSeverity string // "critical" (default), "high", "medium", "low", "info"
}

// GetSlackConfig returns the per-tenant Slack settings for an org. Used by
// the SARIF handler when deciding whether/where to fire the scan-summary
// alert. Multi-tenant safe default: orgs that have not explicitly enabled
// Slack get NO alerts (the founder's global SLACK_WEBHOOK_URL is reserved
// for ops-level events like signups/upgrades, NOT customer scan output).
func GetSlackConfig(db *pgxpool.Pool, ctx context.Context, orgID string, cr *crypto.Crypto) SlackConfig {
	var (
		enabled bool
		rawCfg  []byte
		encCfg  []byte
	)
	err := db.QueryRow(ctx,
		`SELECT enabled, COALESCE(config, '{}'::jsonb), config_enc FROM integration_configs
		 WHERE org_id = $1 AND provider = 'slack'`,
		orgID,
	).Scan(&enabled, &rawCfg, &encCfg)
	if err != nil {
		// No row → not configured. Stay quiet.
		return SlackConfig{Enabled: false}
	}
	cfg := map[string]string{}
	// B-1: dual-read — decrypt config_enc if present, else legacy plaintext.
	_ = json.Unmarshal(decodeConfig(cr, encCfg, rawCfg), &cfg)
	return SlackConfig{
		Enabled:     enabled,
		WebhookURL:  cfg["webhook_url"],
		MinSeverity: normalizeMinSeverity(cfg["min_severity"]),
	}
}

// JiraConfig holds the per-tenant Jira credentials.
type JiraConfig struct {
	Enabled     bool
	BaseURL     string
	Email       string
	APIToken    string
	ProjectKey  string
	MinSeverity string // "critical" (default), "high", "medium", "low", "info"
}

// IsComplete reports whether all four credential fields are populated. Used
// by the SARIF handler to decide whether to attempt a Jira call at all.
func (j JiraConfig) IsComplete() bool {
	return j.BaseURL != "" && j.Email != "" && j.APIToken != "" && j.ProjectKey != ""
}

// GetJiraConfig returns per-tenant Jira credentials for an org. Caller falls
// back to the global JIRA_* env-vars only when Enabled is true and any
// individual credential field is empty.
func GetJiraConfig(db *pgxpool.Pool, ctx context.Context, orgID string, cr *crypto.Crypto) JiraConfig {
	var (
		enabled bool
		rawCfg  []byte
		encCfg  []byte
	)
	err := db.QueryRow(ctx,
		`SELECT enabled, COALESCE(config, '{}'::jsonb), config_enc FROM integration_configs
		 WHERE org_id = $1 AND provider = 'jira'`,
		orgID,
	).Scan(&enabled, &rawCfg, &encCfg)
	if err != nil {
		return JiraConfig{Enabled: false}
	}
	cfg := map[string]string{}
	// B-1: dual-read — decrypt config_enc if present, else legacy plaintext.
	_ = json.Unmarshal(decodeConfig(cr, encCfg, rawCfg), &cfg)
	return JiraConfig{
		Enabled:     enabled,
		BaseURL:     cfg["base_url"],
		Email:       cfg["email"],
		APIToken:    cfg["api_token"],
		ProjectKey:  cfg["project_key"],
		MinSeverity: normalizeMinSeverity(cfg["min_severity"]),
	}
}
