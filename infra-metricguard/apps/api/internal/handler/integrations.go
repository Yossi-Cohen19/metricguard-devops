package handler

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
)

// integrationsToggleMaxBytes caps the PUT /api/v1/integrations/{provider}
// body. The payload is a handful of short config strings (URLs, tokens,
// project keys); 16 KiB is far above any real config and bounds the
// authenticated JSON endpoint. (G1)
const integrationsToggleMaxBytes = 16 << 10

// IntegrationsHandler manages per-org integration config (Jira auto-create, Slack, etc.).
type IntegrationsHandler struct {
	db                 DB
	log                *slog.Logger
	cr                 *crypto.Crypto // envelope crypto for integration secrets at rest (B-1)
	internalProxyToken string
}

// NewIntegrationsHandler creates a new IntegrationsHandler.
func NewIntegrationsHandler(db DB, log *slog.Logger, cr *crypto.Crypto, internalProxyToken ...string) *IntegrationsHandler {
	token := ""
	if len(internalProxyToken) > 0 {
		token = strings.TrimSpace(internalProxyToken[0])
	}
	return &IntegrationsHandler{db: db, log: log, cr: cr, internalProxyToken: token}
}

// IntegrationConfigResponse is returned to the frontend. Sensitive fields
// (full webhook URLs, API tokens) are masked — the frontend only ever needs
// to know that *something* is configured and whether the toggle is on.
//
// LastAlertAt (Plan 4 Phase 3 Inc 11.5) is the wall-clock of the most-
// recent successful alert dispatch through this integration. Nil =
// never fired (configured-but-quiet). The dedicated GET /api/v1/
// integrations/{provider}/last endpoint is the SWR-friendly read path
// for the IntegrationLastFired widget; including the field on List is
// a convenience for the Settings page initial render so it doesn't have
// to make N additional per-provider requests on first paint.
type IntegrationConfigResponse struct {
	Provider         string     `json:"provider"`
	Enabled          bool       `json:"enabled"`
	MinSeverity      string     `json:"min_severity"`
	SlackWebhookMask string     `json:"slack_webhook_url_mask,omitempty"`
	JiraBaseURL      string     `json:"jira_base_url,omitempty"`
	JiraEmail        string     `json:"jira_email,omitempty"`
	JiraTokenMask    string     `json:"jira_api_token_mask,omitempty"`
	JiraProjectKey   string     `json:"jira_project_key,omitempty"`
	LastAlertAt      *time.Time `json:"last_alert_at,omitempty"`

	// Wave-3 LCFL provider fields (Sprint 2.2). All sensitive fields
	// (api keys, tokens, secrets, service-account JSON) are masked in
	// the response — frontend never sees the cleartext credential.
	// Non-sensitive fields (URL, site, region, project_id, resource_uri,
	// negotiated rate) are echoed verbatim so the UI can display
	// "currently configured for project foo / region us-east-1 / etc."
	PromURL            string `json:"prometheus_url,omitempty"`
	PromTokenMask      string `json:"prometheus_token_mask,omitempty"`
	PromBasicAuth      string `json:"prometheus_basic_auth_user,omitempty"`
	DDAPIKeyMask       string `json:"datadog_api_key_mask,omitempty"`
	DDAppKeyMask       string `json:"datadog_app_key_mask,omitempty"`
	DDSite             string `json:"datadog_site,omitempty"`
	AWSAccessKeyID     string `json:"aws_access_key_id,omitempty"`
	AWSSecretMask      string `json:"aws_secret_access_key_mask,omitempty"`
	AWSRegion          string `json:"aws_region,omitempty"`
	GCPServiceMask     string `json:"gcp_service_account_mask,omitempty"`
	GCPProjectID       string `json:"gcp_project_id,omitempty"`
	AzTenantID         string `json:"azure_tenant_id,omitempty"`
	AzClientID         string `json:"azure_client_id,omitempty"`
	AzSecretMask       string `json:"azure_client_secret_mask,omitempty"`
	AzSubID            string `json:"azure_subscription_id,omitempty"`
	AzResourceURI      string `json:"azure_resource_uri,omitempty"`
	AzRate             string `json:"azure_rate_per_series,omitempty"`
	MimirURL           string `json:"mimir_url,omitempty"`
	MimirTenantMask    string `json:"mimir_tenant_id_mask,omitempty"`
	MimirTokenMask     string `json:"mimir_token_mask,omitempty"`
	TempoURL           string `json:"tempo_url,omitempty"`
	TempoTenantMask    string `json:"tempo_tenant_id_mask,omitempty"`
	TempoTokenMask     string `json:"tempo_token_mask,omitempty"`
	TempoBasicMask     string `json:"tempo_basic_auth_mask,omitempty"`
	TempoSpanAttrGuard bool   `json:"tempo_span_attr_guard,omitempty"`
	SignozURL          string `json:"signoz_url,omitempty"`
	SignozAPIKeyMask   string `json:"signoz_api_key_mask,omitempty"`
	OTelBackend        string `json:"otel_backend,omitempty"`
}

// lcflProviders is the set of providers added by Wave-2/Wave-2.5 LCFL
// and exposed via the Settings UI. The set matches migrations 024 and
// 030, which extended the integration_configs CHECK constraint.
//
// NOTE: storing a provider config here is tier-agnostic; the SCANNER
// enforces Enterprise-only LCFL execution (core/license.py
// cardinality_feedback_allowed). A non-Enterprise tenant can persist a
// config but it never drives an outbound query until the tier allows it.
var lcflProviders = map[string]struct{}{
	"prometheus": {},
	"datadog":    {},
	"cloudwatch": {},
	"gcp":        {},
	"azure":      {},
	"mimir":      {},
	"tempo":      {},
	"signoz":     {},
	"otel":       {},
}

// IsLcflProvider returns true iff `provider` is one of the LCFL
// vendor keys persisted in `integration_configs` since migrations 024/030.
// Exposed for the worker (Sprint 2.3) to enumerate enabled tenants.
func IsLcflProvider(provider string) bool {
	_, ok := lcflProviders[provider]
	return ok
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

func (h *IntegrationsHandler) requireDashboardMutationProxy(w http.ResponseWriter, r *http.Request) bool {
	if h.internalProxyToken == "" {
		return true
	}
	provided := strings.TrimSpace(r.Header.Get("X-Internal-Provision-Token"))
	if subtle.ConstantTimeCompare([]byte(provided), []byte(h.internalProxyToken)) != 1 {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
		return false
	}
	return true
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
		`SELECT provider, enabled, config_enc, last_alert_at FROM integration_configs WHERE org_id = $1`,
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
			provider    string
			enabled     bool
			encCfg      []byte
			lastAlertAt *time.Time
		)
		if err := rows.Scan(&provider, &enabled, &encCfg, &lastAlertAt); err != nil {
			continue
		}
		var cfg map[string]string
		// B-1: secrets are read from the encrypted column only.
		_ = json.Unmarshal(decodeConfig(h.cr, encCfg), &cfg)
		c := IntegrationConfigResponse{
			Provider:    provider,
			Enabled:     enabled,
			MinSeverity: normalizeMinSeverity(cfg["min_severity"]),
			LastAlertAt: lastAlertAt,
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
		// Wave-3 LCFL providers (Sprint 2.2) — mirror the per-provider
		// surfaces. Sensitive fields masked; URLs / project IDs / regions
		// echoed for the Settings UI display.
		if IsLcflProvider(provider) {
			populateLcflResponse(&c, provider, cfg)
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
	if !h.requireDashboardMutationProxy(w, r) {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, integrationsToggleMaxBytes)
	var req struct {
		Enabled        bool    `json:"enabled"`
		MinSeverity    *string `json:"min_severity,omitempty"`
		WebhookURL     *string `json:"webhook_url,omitempty"`
		JiraBaseURL    *string `json:"jira_base_url,omitempty"`
		JiraEmail      *string `json:"jira_email,omitempty"`
		JiraAPIToken   *string `json:"jira_api_token,omitempty"`
		JiraProjectKey *string `json:"jira_project_key,omitempty"`

		// Wave-3 LCFL provider fields (Sprint 2.2). Same write-only
		// semantics as the Jira/Slack fields: omitted/null leaves
		// existing untouched; empty string clears.
		PromURL               *string `json:"prometheus_url,omitempty"`
		PromToken             *string `json:"prometheus_token,omitempty"`
		PromBasicAuthUser     *string `json:"prometheus_basic_auth_user,omitempty"`
		PromBasicAuthPass     *string `json:"prometheus_basic_auth_pass,omitempty"`
		DDAPIKey              *string `json:"datadog_api_key,omitempty"`
		DDAppKey              *string `json:"datadog_app_key,omitempty"`
		DDSite                *string `json:"datadog_site,omitempty"`
		AWSAccessKeyID        *string `json:"aws_access_key_id,omitempty"`
		AWSSecretAccessKey    *string `json:"aws_secret_access_key,omitempty"`
		AWSSessionToken       *string `json:"aws_session_token,omitempty"`
		AWSRegion             *string `json:"aws_region,omitempty"`
		GCPServiceAccountJSON *string `json:"gcp_service_account_json,omitempty"`
		GCPProjectID          *string `json:"gcp_project_id,omitempty"`
		AzTenantID            *string `json:"azure_tenant_id,omitempty"`
		AzClientID            *string `json:"azure_client_id,omitempty"`
		AzClientSecret        *string `json:"azure_client_secret,omitempty"`
		AzSubscriptionID      *string `json:"azure_subscription_id,omitempty"`
		AzResourceURI         *string `json:"azure_resource_uri,omitempty"`
		AzRate                *string `json:"azure_rate_per_series,omitempty"`
		MimirURL              *string `json:"mimir_url,omitempty"`
		MimirTenantID         *string `json:"mimir_tenant_id,omitempty"`
		MimirToken            *string `json:"mimir_token,omitempty"`
		TempoURL              *string `json:"tempo_url,omitempty"`
		TempoTenantID         *string `json:"tempo_tenant_id,omitempty"`
		TempoToken            *string `json:"tempo_token,omitempty"`
		TempoBasicAuth        *string `json:"tempo_basic_auth,omitempty"`
		TempoSpanAttrGuard    *bool   `json:"tempo_span_attr_guard,omitempty"`
		SignozURL             *string `json:"signoz_url,omitempty"`
		SignozAPIKey          *string `json:"signoz_api_key,omitempty"`
		OTelBackend           *string `json:"otel_backend,omitempty"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large"})
		return
	}

	provider := chi.URLParam(r, "provider")
	// rank=45: "teams" was in the allowlist but no MS Teams notifier exists
	// under internal/integration/, and sarif.go's alert dispatcher only
	// dispatches to Slack + Jira. Accepting a teams config silently dropped
	// every alert; better to refuse the PUT so the dashboard surfaces the
	// "unsupported provider" error and the customer doesn't think it's wired.
	if provider != "jira" && provider != "slack" && !IsLcflProvider(provider) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid provider"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	// rank=46: wrap read + UPSERT in a single tx. The transaction advisory
	// lock serializes all concurrent PUTs for the same (org, provider),
	// including the first-create race where SELECT ... FOR UPDATE has no row
	// to lock yet. Existing rows still use FOR UPDATE below as a second,
	// row-level guard for ordinary update serialization.
	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("integrations toggle: begin tx", "error", err, "provider", provider, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "toggle failed"})
		return
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx,
		`SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2::text, 0))`,
		orgID, provider,
	); err != nil {
		h.log.Error("integrations toggle: advisory lock", "error", err, "provider", provider, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "toggle failed"})
		return
	}

	// Load existing config so we can merge — caller only sends fields
	// they want to change. B-1: read from the encrypted column only.
	// `existingEnabled` is read purely for the P6-SEC-014 audit row's
	// before_state: it is what distinguishes an enable from a disable
	// (the removal-equivalent) in the lifecycle action below.
	var existingEnc []byte
	var existingEnabled bool
	existingRow := false
	if err := tx.QueryRow(ctx,
		`SELECT config_enc, enabled FROM integration_configs WHERE org_id = $1 AND provider = $2
		 FOR UPDATE`,
		orgID, provider,
	).Scan(&existingEnc, &existingEnabled); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		// Transient DB error reading the existing row — surface as 503 so the
		// caller can retry instead of silently overwriting with a blank merge
		// blob (which would wipe Slack webhook URL / Jira API token).
		h.log.Error("integrations toggle: read existing", "error", err, "provider", provider, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "toggle failed"})
		return
	} else if err == nil {
		existingRow = true
	}
	cfg := map[string]string{}
	if existingRow {
		decoded, decErr := decodeConfigStrict(h.cr, existingEnc)
		if decErr != nil {
			h.log.Error("integrations toggle: existing config decrypt failed", "error", decErr, "provider", provider, "org_id", orgID)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "toggle failed"})
			return
		}
		if err := json.Unmarshal(decoded, &cfg); err != nil {
			// Existing row had bytes but the unmarshal failed — refuse to
			// overwrite a corrupt blob with a merge that would silently drop
			// every preserved-by-omission field. 500 surfaces it for ops.
			h.log.Error("integrations toggle: existing config did not unmarshal", "error", err, "provider", provider, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
			return
		}
	}

	// P6-SEC-014: snapshot the pre-merge shape for the audit row BEFORE the
	// per-provider merge below mutates cfg in place. Field NAMES only — see
	// configuredFieldNames.
	beforeFields := configuredFieldNames(cfg)
	beforeMinSeverity := cfg["min_severity"]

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

	// Wave-3 LCFL provider field merging (Sprint 2.2). One branch per
	// provider; each merges only the fields the request actually sent
	// (nil = leave existing, empty string = explicit clear).
	if provider == "otel" && req.OTelBackend != nil {
		cfg["otel_backend"] = normalizeOTelBackend(*req.OTelBackend)
	}
	if provider == "prometheus" || provider == "otel" {
		if req.PromURL != nil {
			cfg["prometheus_url"] = strings.TrimSpace(*req.PromURL)
		}
		if req.PromToken != nil {
			cfg["prometheus_token"] = strings.TrimSpace(*req.PromToken)
		}
		if req.PromBasicAuthUser != nil {
			cfg["prometheus_basic_auth_user"] = strings.TrimSpace(*req.PromBasicAuthUser)
		}
		if req.PromBasicAuthPass != nil {
			cfg["prometheus_basic_auth_pass"] = strings.TrimSpace(*req.PromBasicAuthPass)
		}
	}
	if provider == "datadog" {
		if req.DDAPIKey != nil {
			cfg["datadog_api_key"] = strings.TrimSpace(*req.DDAPIKey)
		}
		if req.DDAppKey != nil {
			cfg["datadog_app_key"] = strings.TrimSpace(*req.DDAppKey)
		}
		if req.DDSite != nil {
			cfg["datadog_site"] = strings.TrimSpace(*req.DDSite)
		}
	}
	if provider == "cloudwatch" {
		if req.AWSAccessKeyID != nil {
			cfg["aws_access_key_id"] = strings.TrimSpace(*req.AWSAccessKeyID)
		}
		if req.AWSSecretAccessKey != nil {
			cfg["aws_secret_access_key"] = strings.TrimSpace(*req.AWSSecretAccessKey)
		}
		if req.AWSSessionToken != nil {
			cfg["aws_session_token"] = strings.TrimSpace(*req.AWSSessionToken)
		}
		if req.AWSRegion != nil {
			cfg["aws_region"] = strings.TrimSpace(*req.AWSRegion)
		}
	}
	if provider == "gcp" {
		if req.GCPServiceAccountJSON != nil {
			cfg["gcp_service_account_json"] = strings.TrimSpace(*req.GCPServiceAccountJSON)
		}
		if req.GCPProjectID != nil {
			cfg["gcp_project_id"] = strings.TrimSpace(*req.GCPProjectID)
		}
	}
	if provider == "azure" {
		if req.AzTenantID != nil {
			cfg["azure_tenant_id"] = strings.TrimSpace(*req.AzTenantID)
		}
		if req.AzClientID != nil {
			cfg["azure_client_id"] = strings.TrimSpace(*req.AzClientID)
		}
		if req.AzClientSecret != nil {
			cfg["azure_client_secret"] = strings.TrimSpace(*req.AzClientSecret)
		}
		if req.AzSubscriptionID != nil {
			cfg["azure_subscription_id"] = strings.TrimSpace(*req.AzSubscriptionID)
		}
		if req.AzResourceURI != nil {
			cfg["azure_resource_uri"] = strings.TrimSpace(*req.AzResourceURI)
		}
		if req.AzRate != nil {
			cfg["azure_rate_per_series"] = strings.TrimSpace(*req.AzRate)
		}
	}
	if provider == "mimir" || provider == "otel" {
		if req.MimirURL != nil {
			cfg["mimir_url"] = strings.TrimSpace(*req.MimirURL)
		}
		if req.MimirTenantID != nil {
			cfg["mimir_tenant_id"] = strings.TrimSpace(*req.MimirTenantID)
		}
		if req.MimirToken != nil {
			cfg["mimir_token"] = strings.TrimSpace(*req.MimirToken)
		}
	}
	if provider == "tempo" || provider == "otel" {
		if req.TempoURL != nil {
			cfg["tempo_url"] = strings.TrimSpace(*req.TempoURL)
		}
		if req.TempoTenantID != nil {
			cfg["tempo_tenant_id"] = strings.TrimSpace(*req.TempoTenantID)
		}
		if req.TempoToken != nil {
			cfg["tempo_token"] = strings.TrimSpace(*req.TempoToken)
		}
		if req.TempoBasicAuth != nil {
			cfg["tempo_basic_auth"] = strings.TrimSpace(*req.TempoBasicAuth)
		}
		if req.TempoSpanAttrGuard != nil {
			if *req.TempoSpanAttrGuard {
				cfg["tempo_span_attr_guard"] = "1"
			} else {
				cfg["tempo_span_attr_guard"] = ""
			}
		}
	}
	if provider == "signoz" || provider == "otel" {
		if req.SignozURL != nil {
			cfg["signoz_url"] = strings.TrimSpace(*req.SignozURL)
		}
		if req.SignozAPIKey != nil {
			cfg["signoz_api_key"] = strings.TrimSpace(*req.SignozAPIKey)
		}
	}

	// Refuse to enable Slack without a webhook URL — saves a confusing
	// "toggled on but nothing fires" support ticket later. Same for Jira.
	// LCFL providers mirror the metricguard CLI's gating via
	// lcflValidateRequired so the worker can build a valid env-var triple.
	if req.Enabled {
		if err := lcflValidateRequired(provider, cfg); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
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

	// B-1: store the secret-bearing config envelope-encrypted only.
	encCfg, encErr := encodeConfig(h.cr, mergedCfg)
	if encErr != nil {
		h.log.Error("failed to encrypt integration config", "error", encErr, "provider", provider)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
		return
	}

	if _, err := tx.Exec(ctx,
		`INSERT INTO integration_configs (org_id, provider, enabled, config_enc, updated_at)
		 VALUES ($1, $2, $3, $4, NOW())
		 ON CONFLICT (org_id, provider) DO UPDATE SET enabled = $3, config_enc = $4, updated_at = NOW()`,
		orgID, provider, req.Enabled, encCfg,
	); err != nil {
		h.log.Error("failed to toggle integration", "error", err, "provider", provider)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
		return
	}

	// P6-SEC-014 gap 1 — integration lifecycle audit row, written in the SAME
	// transaction as the upsert so the change and its evidence commit or roll
	// back together (same envelope as policy.history.clear and
	// org.scale_profile.update). A failed audit insert fails the request: a
	// silently-unaudited integration mutation is exactly the hole this closes.
	action, reason := integrationAuditAction(existingRow, existingEnabled, req.Enabled)
	beforeState := jsonState(map[string]any{
		"exists":            existingRow,
		"enabled":           existingRow && existingEnabled,
		"min_severity":      beforeMinSeverity,
		"configured_fields": beforeFields,
	})
	afterState := jsonState(map[string]any{
		"exists":            true,
		"enabled":           req.Enabled,
		"min_severity":      cfg["min_severity"],
		"configured_fields": configuredFieldNames(cfg),
	})
	if _, err := tx.Exec(ctx,
		`INSERT INTO admin_audit_log
			(action_id, actor_user_id, org_id, action, reason, before_state, after_state)
		 VALUES (gen_random_uuid()::text, $1, $2, $3, $4, $5, $6)`,
		integrationAuditActor(r), orgID, action, reason+" ("+provider+")", beforeState, afterState,
	); err != nil {
		h.log.Error("integrations toggle: audit insert failed", "error", err, "provider", provider, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("integrations toggle: commit", "error", err, "provider", provider, "org_id", orgID)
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
	if IsLcflProvider(provider) {
		populateLcflResponse(&resp, provider, cfg)
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- P6-SEC-014 gap 1: integration lifecycle audit (D-18) ---
//
// The Phase 6 audit recorded "integration create/delete has PUT/toggle live
// coverage but no DELETE route in source". That is accurate and still true:
// there is no route, handler, or query anywhere in apps/api that deletes an
// `integration_configs` row (the only `DELETE FROM integration_configs`
// statements in the tree are test fixtures and a commented-out rollback note
// in migrations/down/024 + /030). An integration is therefore never hard-
// deleted; it is created by the first PUT and *removed in effect* by a PUT
// that sets enabled=false or clears its credentials — both of which land in
// Toggle above.
//
// So rather than invent a DELETE route the dashboard has no affordance for,
// the audit hook goes where the lifecycle actually happens: one
// admin_audit_log row per Toggle, with the action naming the transition so
// "who removed this integration and when" is answerable from the same table
// that already answers it for org settings, policy history, and the founder
// mutations. If a hard-delete route is ever added it must write a row here
// too — enforced by the fail-closed audit insert in Toggle.

const (
	integrationAuditCreate  = "integration.config.create"
	integrationAuditUpdate  = "integration.config.update"
	integrationAuditEnable  = "integration.config.enable"
	integrationAuditDisable = "integration.config.disable"
)

// integrationAuditAction maps the (had-row, was-enabled, will-be-enabled)
// triple to the audit action and its reason string. Pure, so the transition
// table is unit-testable without a database.
//
// `disable` is the removal-equivalent transition — the closest thing to a
// delete this surface has — and is the row a reviewer looks for when asking
// "when did this org's alerting stop?".
func integrationAuditAction(existed, wasEnabled, willBeEnabled bool) (action string, reason string) {
	switch {
	case !existed:
		return integrationAuditCreate, "integration configuration created via dashboard"
	case !wasEnabled && willBeEnabled:
		return integrationAuditEnable, "integration enabled via dashboard"
	case wasEnabled && !willBeEnabled:
		return integrationAuditDisable, "integration disabled via dashboard"
	default:
		return integrationAuditUpdate, "integration configuration updated via dashboard"
	}
}

// integrationAuditActor resolves the acting user for an integration audit
// row. The dashboard proxy forwards the Clerk user id as X-MG-Actor-User-ID
// (same header org settings and policy history already use); the CLI and any
// direct license-key caller do not, and fall back to "dashboard" rather than
// fabricating an identity. Bounded at 200 chars so an attacker-supplied
// header cannot write an unbounded value into the audit table.
func integrationAuditActor(r *http.Request) string {
	actor := strings.TrimSpace(r.Header.Get("X-MG-Actor-User-ID"))
	if actor == "" {
		return "dashboard"
	}
	if len(actor) > 200 {
		return actor[:200]
	}
	return actor
}

// configuredFieldNames returns the sorted NAMES of the config keys that hold
// a non-empty value.
//
// REDACTION CONTRACT: names only, never values. The decrypted cfg map holds
// live secrets (slack webhook URLs, Jira API tokens, AWS secret access keys,
// GCP service-account JSON, SigNoz API keys); admin_audit_log is not an
// encrypted column, so putting any cfg VALUE in before_state/after_state
// would move plaintext credentials into a table the founder admin console
// renders. The field-name list is enough to answer "which credentials did
// this change touch" without ever storing one.
func configuredFieldNames(cfg map[string]string) []string {
	names := make([]string, 0, len(cfg))
	for k, v := range cfg {
		if strings.TrimSpace(v) == "" {
			continue
		}
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}

// IntegrationLastResponse is the body returned by GET /api/v1/integrations/
// {provider}/last. last_alert_at is null when the integration row exists
// but has never fired (configured-but-quiet); 404 is returned when there
// is no integration_configs row for the (org, provider) tuple at all.
type IntegrationLastResponse struct {
	Provider    string     `json:"provider"`
	LastAlertAt *time.Time `json:"last_alert_at"`
}

// Last returns the most-recent dispatch time for an org's Slack or Jira
// integration. Powers the Frontend SettingsIntegrationCard
// IntegrationLastFired SWR widget (Plan 4 Phase 3 Inc 11.5) so customers
// can confirm their integration is actually delivering without grepping
// Slack channel history.
//
// GET /api/v1/integrations/{provider}/last
//
// Behavior:
//   - 401 if org context is missing.
//   - 400 if provider is not in {slack, jira}.
//   - 404 if no integration_configs row exists for (org, provider).
//   - 200 with {"provider":..., "last_alert_at":null} when the row exists
//     but last_alert_at is NULL (configured but never fired).
//   - 200 with {"provider":..., "last_alert_at":"<RFC3339>"} otherwise.
//
// Writes to last_alert_at happen in recordIntegrationFire below, called
// from every real alert dispatch site (SARIF scan-summary Slack, auto-
// create Jira, and the Settings test-alert button).
func (h *IntegrationsHandler) Last(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	provider := chi.URLParam(r, "provider")
	if provider != "slack" && provider != "jira" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid provider"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	// **time.Time so pgx can scan NULL into a nil *time.Time. *time.Time
	// alone would fail "cannot scan NULL into *time.Time".
	var lastAlertAt *time.Time
	err := h.db.QueryRow(ctx,
		`SELECT last_alert_at FROM integration_configs
		 WHERE org_id = $1 AND provider = $2`,
		orgID, provider,
	).Scan(&lastAlertAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "integration not configured"})
		return
	}
	if err != nil {
		h.log.Error("integrations last: query", "error", err, "org_id", orgID, "provider", provider)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	writeJSON(w, http.StatusOK, IntegrationLastResponse{
		Provider:    provider,
		LastAlertAt: lastAlertAt,
	})
}

// LcflEnvResponse carries the scanner env-var map. Keys are MG_<VENDOR>_*
// / cloud-SDK env-var names; values are the per-tenant credentials drawn
// from the decrypted integration_configs rows.
type LcflEnvResponse struct {
	Env map[string]string `json:"env"`
}

// LcflEnv returns the MG_<VENDOR>_* environment-variable map the scanner
// needs to run the Live Cardinality Feedback Loop against this org's
// configured providers. The CLI (`metricguard scan`) calls this with its
// X-License-Key at scan start and injects the result into its process env
// before LCFL runs — so a tenant configures providers once in the
// dashboard and every CI scan picks them up without per-pipeline secret
// wiring.
//
// SECURITY: this returns the org's OWN decrypted credentials to the org's
// OWN license key over HTTPS. It is mounted under LicenseAuth + ProGuard
// and additionally RequirePro-gated (Enterprise plan), matching the
// scanner's Enterprise-only LCFL gate (core/license.py
// cardinality_feedback_allowed). Credential values are redacted in logs by
// the slog MaskingHandler. Only ENABLED LCFL providers are included; a
// disabled or unconfigured provider contributes nothing.
//
// GET /api/v1/integrations/lcfl/env  (LicenseAuth + ProGuard + RequirePro)
func (h *IntegrationsHandler) LcflEnv(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx,
		`SELECT provider, config_enc FROM integration_configs
		 WHERE org_id = $1 AND enabled = true`,
		orgID,
	)
	if err != nil {
		h.log.Error("lcfl env: query integrations", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	merged := map[string]string{}
	for rows.Next() {
		var (
			provider string
			encCfg   []byte
		)
		if err := rows.Scan(&provider, &encCfg); err != nil {
			continue
		}
		if !IsLcflProvider(provider) {
			continue
		}
		var cfg map[string]string
		// B-1: secrets read from the encrypted column only.
		if err := json.Unmarshal(decodeConfig(h.cr, encCfg), &cfg); err != nil {
			continue
		}
		for k, v := range LcflProviderEnvVars(provider, cfg) {
			merged[k] = v
		}
	}
	if err := rows.Err(); err != nil {
		h.log.Error("lcfl env: rows iteration", "error", err, "org_id", orgID)
	}

	writeJSON(w, http.StatusOK, LcflEnvResponse{Env: merged})
}

// recordIntegrationFire stamps integration_configs.last_alert_at = NOW()
// for the (orgID, provider) tuple. Called from every real alert dispatch
// site (SARIF scan-summary Slack, auto-created Jira issue, Settings test-
// alert button).
//
// Best-effort: a heartbeat-write failure must NEVER block the caller (the
// alert ALREADY fired — the heartbeat is a UI affordance, not part of the
// alert delivery contract). Errors are logged at WARN and otherwise
// swallowed. The function also no-ops on an empty org or an unrecognized
// provider so a stray caller can't silently create rows with garbage
// provider names (the CHECK constraint on integration_configs.provider
// would in fact reject those, but defense in depth keeps the call sites
// simple — pass through whatever provider name you have and the helper
// filters).
//
// The UPDATE intentionally targets only existing rows: an org that has
// never configured Slack/Jira through the Settings PUT will have no row,
// and we don't want to create one here (the row's enabled flag and
// config_enc blob would be missing, breaking subsequent List / Toggle
// reads). Real fires only happen against configured integrations, so the
// no-row case is by construction unreachable from the dispatch sites —
// but if it ever happens, log + swallow keeps the alert delivery path
// honest.
func recordIntegrationFire(db DB, ctx context.Context, orgID, provider string, log *slog.Logger) {
	if orgID == "" {
		return
	}
	if provider != "slack" && provider != "jira" {
		return
	}

	// Detached short timeout — the alert dispatch has already completed
	// in the caller's context. If the heartbeat write hits a pool slot
	// shortage, fail fast rather than queueing behind the upload that
	// already returned 201 to the user.
	fireCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	if _, err := db.Exec(fireCtx,
		`UPDATE integration_configs SET last_alert_at = NOW()
		 WHERE org_id = $1 AND provider = $2`,
		orgID, provider,
	); err != nil {
		// Best-effort: log + swallow. NEVER propagate up.
		log.Warn("integration heartbeat write failed",
			"error", err, "org_id", orgID, "provider", provider)
	}
}

// IsAutoCreateEnabled checks the DB for whether an org has Jira auto-create on.
func IsAutoCreateEnabled(db DB, ctx context.Context, orgID string) bool {
	var enabled bool
	err := db.QueryRow(ctx,
		`SELECT enabled FROM integration_configs WHERE org_id = $1 AND provider = 'jira'`,
		orgID,
	).Scan(&enabled)
	if err != nil {
		// rank=47: distinguish "no row" (legitimate not-configured) from a
		// transient DB error (worth a warn so an outage that silently
		// suppresses every Jira auto-create is debuggable). slog.Default()
		// keeps these helpers logger-free so call sites in sarif.go don't
		// need to thread h.log through.
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("integration config lookup failed", "error", err, "org_id", orgID, "provider", "jira")
		}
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
func GetSlackConfig(db DB, ctx context.Context, orgID string, cr *crypto.Crypto) SlackConfig {
	var (
		enabled bool
		encCfg  []byte
	)
	err := db.QueryRow(ctx,
		`SELECT enabled, config_enc FROM integration_configs
		 WHERE org_id = $1 AND provider = 'slack'`,
		orgID,
	).Scan(&enabled, &encCfg)
	if err != nil {
		// rank=47: no row → not configured (quiet); transient error → warn
		// + still return disabled. Pre-rank=47 the swallowed-error path
		// looked identical to "user never enabled Slack" — a DB blip would
		// silently mute every scan-summary alert until the pool recovered.
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("integration config lookup failed", "error", err, "org_id", orgID, "provider", "slack")
		}
		return SlackConfig{Enabled: false}
	}
	cfg := map[string]string{}
	// B-1: secrets read from the encrypted column only.
	_ = json.Unmarshal(decodeConfig(cr, encCfg), &cfg)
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

// integrationTestMaxBytes caps the POST /api/v1/integrations/{provider}/test
// body. The proxy at apps/frontend/src/app/api/proxy/integrations/[provider]/test/route.ts
// sends a tiny `{test_mode, subject_prefix, severity, synthetic}` envelope —
// 4 KiB is the existing small-POST pattern. (Audit batch rank=12)
const integrationTestMaxBytes = 4 << 10

// IntegrationTestRequest is the request body for POST /integrations/{provider}/test.
// All fields are optional; defaults are applied below so a body-less POST from
// the Settings "Send test alert" button still works.
type IntegrationTestRequest struct {
	TestMode      bool   `json:"test_mode"`
	SubjectPrefix string `json:"subject_prefix"`
	Severity      string `json:"severity"`
	Synthetic     bool   `json:"synthetic"`
}

// IntegrationTestResponse is the response body for a successful test dispatch.
type IntegrationTestResponse struct {
	Success  bool   `json:"success"`
	Provider string `json:"provider"`
	SentAt   string `json:"sent_at"`
	DryRun   bool   `json:"dry_run"`
}

// Test dispatches a synthetic [TEST]-prefixed alert through the per-org
// integration so the Settings "Send test alert" button can verify the
// webhook URL / API token actually work end-to-end.
//
// POST /api/v1/integrations/{provider}/test  (LicenseAuth + ProGuard)
//
// Audit batch rank=12 — without this endpoint the Settings test button
// 404s and customers cannot validate their integration setup before
// their first real critical finding fires.
//
// Behavior:
//   - provider ∈ {slack, jira} (mirrors proxy ALLOWED_PROVIDERS); else 400.
//   - 412 integration_not_configured if the per-org config is missing /
//     incomplete / disabled — this is the signal the proxy surfaces to the
//     UI as "Configure Slack/Jira first."
//   - On success returns {success:true, provider, sent_at, dry_run:true}.
//     dry_run=true is permanent for this endpoint: the alert IS sent, but
//     it never triggers downstream founder fanout (we directly invoke the
//     per-org Slack/Jira client, bypassing any global Notifier path).
//   - Upstream errors (slack 4xx/5xx, jira API failure) are masked at the
//     handler boundary the same way CreateJiraIssue does (G1-08).
func (h *IntegrationsHandler) Test(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}
	if !h.requireDashboardMutationProxy(w, r) {
		return
	}

	provider := chi.URLParam(r, "provider")
	if provider != "slack" && provider != "jira" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_provider"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, integrationTestMaxBytes)
	var req IntegrationTestRequest
	// Tolerate an empty body — the proxy sends a payload, but a direct
	// curl-from-CLI may not. Defaults below cover both paths.
	if r.ContentLength != 0 {
		if err := decodeJSON(r, &req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large (max 4KiB)"})
			return
		}
	}
	if req.SubjectPrefix == "" {
		req.SubjectPrefix = "[TEST]"
	}
	if req.Severity == "" {
		req.Severity = "critical"
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	synthetic := integration.CriticalFinding{
		RuleID:     "MG-TEST-001",
		Severity:   req.Severity,
		Repository: "metricguard/test",
		FilePath:   "test/synthetic.go",
		Message: fmt.Sprintf(
			"%s MetricGuard integration test. This is a synthetic finding to verify your %s integration works end-to-end. No action required.",
			req.SubjectPrefix, provider,
		),
	}

	switch provider {
	case "slack":
		cfg := GetSlackConfig(h.db, ctx, orgID, h.cr)
		if !cfg.Enabled || cfg.WebhookURL == "" {
			writeJSON(w, http.StatusPreconditionFailed, map[string]string{
				"error":  "integration_not_configured",
				"detail": "Slack integration is disabled or webhook URL is missing. Enable Slack in Settings and save a webhook URL first.",
			})
			return
		}
		sc := integration.NewSlackClient(cfg.WebhookURL)
		if err := sc.SendCardinalityAlert(synthetic); err != nil {
			h.log.Error("integration test slack send failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "slack test send failed — check webhook URL"})
			return
		}
	case "jira":
		cfg := GetJiraConfig(h.db, ctx, orgID, h.cr)
		if !cfg.Enabled || !cfg.IsComplete() {
			writeJSON(w, http.StatusPreconditionFailed, map[string]string{
				"error":  "integration_not_configured",
				"detail": "Jira integration is disabled or credentials are incomplete. Enable Jira and supply base_url, email, api_token, and project_key first.",
			})
			return
		}
		jc := integration.NewJiraClient(cfg.BaseURL, cfg.Email, cfg.APIToken, cfg.ProjectKey)
		if _, err := jc.CreateIssue(synthetic); err != nil {
			h.log.Error("integration test jira create failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "jira test failed — check integration settings"})
			return
		}
	}

	// Plan 4 Phase 3 Inc 11.5 — stamp last_alert_at on a successful test
	// dispatch too. The test button is the customer's primary "did my
	// integration actually fire?" affordance, so the heartbeat widget
	// should reflect it as a real fire.
	recordIntegrationFire(h.db, ctx, orgID, provider, h.log)

	h.log.Info("integration test dispatched",
		"provider", provider, "org_id", orgID, "test_mode", req.TestMode)

	writeJSON(w, http.StatusOK, IntegrationTestResponse{
		Success:  true,
		Provider: provider,
		SentAt:   time.Now().UTC().Format(time.RFC3339),
		DryRun:   true,
	})
}

// GetJiraConfig returns per-tenant Jira credentials for an org. Caller falls
// back to the global JIRA_* env-vars only when Enabled is true and any
// individual credential field is empty.
func GetJiraConfig(db DB, ctx context.Context, orgID string, cr *crypto.Crypto) JiraConfig {
	var (
		enabled bool
		encCfg  []byte
	)
	err := db.QueryRow(ctx,
		`SELECT enabled, config_enc FROM integration_configs
		 WHERE org_id = $1 AND provider = 'jira'`,
		orgID,
	).Scan(&enabled, &encCfg)
	if err != nil {
		// rank=47: same partial-quiet trap as GetSlackConfig.
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("integration config lookup failed", "error", err, "org_id", orgID, "provider", "jira")
		}
		return JiraConfig{Enabled: false}
	}
	cfg := map[string]string{}
	// B-1: secrets read from the encrypted column only.
	_ = json.Unmarshal(decodeConfig(cr, encCfg), &cfg)
	return JiraConfig{
		Enabled:     enabled,
		BaseURL:     cfg["base_url"],
		Email:       cfg["email"],
		APIToken:    cfg["api_token"],
		ProjectKey:  cfg["project_key"],
		MinSeverity: normalizeMinSeverity(cfg["min_severity"]),
	}
}

// lcflValidateRequired returns a client error when an LCFL provider is
// being enabled without the minimum fields its scanner live-provider
// requires. Slack/Jira keep their own validation in Toggle; this is a
// no-op for non-LCFL providers.
func lcflValidateRequired(provider string, cfg map[string]string) error {
	switch provider {
	case "prometheus":
		// Match the scanner contract at
		// metricguard/engines/live_providers/__init__.py — only
		// MG_PROM_URL is required. Auth (Bearer token OR HTTP basic) is
		// optional; some Prometheus instances are reachable
		// unauthenticated (network-ACL'd or open by design). When auth
		// IS supplied it must be self-consistent: not both modes at
		// once, and basic-auth user+pass must be paired (Codex Gate A
		// BLOCK#3 fix).
		if cfg["prometheus_url"] == "" {
			return errInvalid("prometheus_url is required to enable LCFL on Prometheus")
		}
		hasToken := cfg["prometheus_token"] != ""
		hasBasicUser := cfg["prometheus_basic_auth_user"] != ""
		hasBasicPass := cfg["prometheus_basic_auth_pass"] != ""
		if hasToken && (hasBasicUser || hasBasicPass) {
			return errInvalid("prometheus auth modes are mutually exclusive: set EITHER prometheus_token OR prometheus_basic_auth_user/pass, not both")
		}
		if hasBasicUser != hasBasicPass {
			return errInvalid("prometheus basic auth requires BOTH prometheus_basic_auth_user and prometheus_basic_auth_pass (or neither)")
		}
	case "datadog":
		if cfg["datadog_api_key"] == "" || cfg["datadog_app_key"] == "" || cfg["datadog_site"] == "" {
			return errInvalid("datadog_api_key, datadog_app_key, and datadog_site are required to enable LCFL on DataDog")
		}
	case "cloudwatch":
		if cfg["aws_access_key_id"] == "" || cfg["aws_secret_access_key"] == "" {
			return errInvalid("aws_access_key_id and aws_secret_access_key are required to enable LCFL on CloudWatch")
		}
	case "gcp":
		if cfg["gcp_service_account_json"] == "" {
			return errInvalid("gcp_service_account_json is required to enable LCFL on GCP Cloud Monitoring")
		}
	case "azure":
		missing := []string{}
		for _, field := range []string{"azure_tenant_id", "azure_client_id", "azure_client_secret", "azure_subscription_id", "azure_resource_uri"} {
			if cfg[field] == "" {
				missing = append(missing, field)
			}
		}
		if len(missing) > 0 {
			return errInvalid("azure LCFL requires: " + strings.Join(missing, ", "))
		}
	case "mimir":
		if cfg["mimir_url"] == "" {
			return errInvalid("mimir_url is required to enable LCFL on Grafana Mimir")
		}
	case "tempo":
		if cfg["tempo_url"] == "" {
			return errInvalid("tempo_url is required to enable LCFL on Grafana Tempo")
		}
		if cfg["tempo_token"] != "" && cfg["tempo_basic_auth"] != "" {
			return errInvalid("tempo auth modes are mutually exclusive: set EITHER tempo_token OR tempo_basic_auth, not both")
		}
	case "signoz":
		if cfg["signoz_url"] == "" || cfg["signoz_api_key"] == "" {
			return errInvalid("signoz_url and signoz_api_key are required to enable LCFL on SigNoz")
		}
	case "otel":
		backend := normalizeOTelBackend(cfg["otel_backend"])
		if backend == "" {
			return errInvalid("otel_backend must be one of: prometheus, mimir, tempo, signoz")
		}
		return lcflValidateRequired(backend, cfg)
	}
	return nil
}

func normalizeOTelBackend(backend string) string {
	normalized := strings.ToLower(strings.TrimSpace(backend))
	switch normalized {
	case "prometheus", "mimir", "tempo", "signoz":
		return normalized
	default:
		return ""
	}
}

// populateLcflResponse mirrors the masked `IntegrationConfigResponse`
// surface for LCFL provider configs. Sensitive material is replaced with
// `maskSecret` output; non-sensitive material (URLs, project IDs,
// regions, resource URIs, negotiated rates) is echoed verbatim so the
// Settings UI can render "currently configured" hints.
func populateLcflResponse(c *IntegrationConfigResponse, provider string, cfg map[string]string) {
	switch provider {
	case "prometheus":
		c.PromURL = cfg["prometheus_url"]
		c.PromTokenMask = maskSecret(cfg["prometheus_token"])
		c.PromBasicAuth = cfg["prometheus_basic_auth_user"] // not secret
	case "datadog":
		c.DDAPIKeyMask = maskSecret(cfg["datadog_api_key"])
		c.DDAppKeyMask = maskSecret(cfg["datadog_app_key"])
		c.DDSite = cfg["datadog_site"]
	case "cloudwatch":
		c.AWSAccessKeyID = cfg["aws_access_key_id"] // public per AWS convention
		c.AWSSecretMask = maskSecret(cfg["aws_secret_access_key"])
		c.AWSRegion = cfg["aws_region"]
	case "gcp":
		c.GCPServiceMask = maskSecret(cfg["gcp_service_account_json"])
		c.GCPProjectID = cfg["gcp_project_id"]
	case "azure":
		c.AzTenantID = cfg["azure_tenant_id"]
		c.AzClientID = cfg["azure_client_id"]
		c.AzSecretMask = maskSecret(cfg["azure_client_secret"])
		c.AzSubID = cfg["azure_subscription_id"]
		c.AzResourceURI = cfg["azure_resource_uri"]
		c.AzRate = cfg["azure_rate_per_series"]
	case "mimir":
		c.MimirURL = cfg["mimir_url"]
		c.MimirTenantMask = maskSecret(cfg["mimir_tenant_id"])
		c.MimirTokenMask = maskSecret(cfg["mimir_token"])
	case "tempo":
		c.TempoURL = cfg["tempo_url"]
		c.TempoTenantMask = maskSecret(cfg["tempo_tenant_id"])
		c.TempoTokenMask = maskSecret(cfg["tempo_token"])
		c.TempoBasicMask = maskSecret(cfg["tempo_basic_auth"])
		c.TempoSpanAttrGuard = cfg["tempo_span_attr_guard"] == "1"
	case "signoz":
		c.SignozURL = cfg["signoz_url"]
		c.SignozAPIKeyMask = maskSecret(cfg["signoz_api_key"])
	case "otel":
		c.OTelBackend = normalizeOTelBackend(cfg["otel_backend"])
		if c.OTelBackend != "" {
			populateLcflResponse(c, c.OTelBackend, cfg)
		}
	}
}

// errInvalid wraps a static-string client error so the LCFL validator
// branches stay terse without depending on errors.New everywhere.
type errInvalid string

func (e errInvalid) Error() string { return string(e) }

// LcflProviderEnvVars returns the canonical scanner env-var triple for
// the given LCFL provider. Used by the SaaS worker (Sprint 2.3) to map
// per-tenant integration_configs rows to the MG_<VENDOR>_* env vars
// the scanner reads. Returned map keys are env-var names; values are
// drawn from the decrypted config map.
//
// Returns an empty map if `provider` is not an LCFL provider or no
// credentials are stored (the scanner will route to NOT_QUERIED).
func LcflProviderEnvVars(provider string, cfg map[string]string) map[string]string {
	out := map[string]string{}
	switch provider {
	case "otel":
		backend := normalizeOTelBackend(cfg["otel_backend"])
		if backend == "" {
			return out
		}
		for k, v := range LcflProviderEnvVars(backend, cfg) {
			out[k] = v
		}
		if len(out) > 0 {
			out["MG_OTEL_BACKEND"] = backend
		}
	case "prometheus":
		if cfg["prometheus_url"] != "" {
			out["MG_PROM_ENABLED"] = "1"
			out["MG_PROM_URL"] = cfg["prometheus_url"]
			if cfg["prometheus_token"] != "" {
				out["MG_PROM_TOKEN"] = cfg["prometheus_token"]
			}
			if cfg["prometheus_basic_auth_user"] != "" && cfg["prometheus_basic_auth_pass"] != "" {
				out["MG_PROM_BASIC_AUTH"] = cfg["prometheus_basic_auth_user"] + ":" + cfg["prometheus_basic_auth_pass"]
			}
		}
	case "datadog":
		if cfg["datadog_api_key"] != "" && cfg["datadog_app_key"] != "" {
			out["MG_DD_ENABLED"] = "1"
			out["MG_DD_API_KEY"] = cfg["datadog_api_key"]
			out["MG_DD_APP_KEY"] = cfg["datadog_app_key"]
			if cfg["datadog_site"] != "" {
				out["MG_DD_SITE"] = cfg["datadog_site"]
			}
		}
	case "cloudwatch":
		if cfg["aws_access_key_id"] != "" && cfg["aws_secret_access_key"] != "" {
			out["MG_AWS_ENABLED"] = "1"
			out["AWS_ACCESS_KEY_ID"] = cfg["aws_access_key_id"]
			out["AWS_SECRET_ACCESS_KEY"] = cfg["aws_secret_access_key"]
			if cfg["aws_session_token"] != "" {
				out["AWS_SESSION_TOKEN"] = cfg["aws_session_token"]
			}
			if cfg["aws_region"] != "" {
				out["MG_AWS_REGION"] = cfg["aws_region"]
			}
		}
	case "gcp":
		if cfg["gcp_service_account_json"] != "" {
			out["MG_GCP_ENABLED"] = "1"
			// The scanner reads GOOGLE_APPLICATION_CREDENTIALS as a
			// path. The worker (Sprint 2.3) is responsible for writing
			// the cfg["gcp_service_account_json"] contents to a tmpfile
			// and pointing GOOGLE_APPLICATION_CREDENTIALS at it; the
			// special "MG_GCP_SA_JSON" key in this map carries the
			// cleartext for the worker to handle.
			out["MG_GCP_SA_JSON"] = cfg["gcp_service_account_json"]
			if cfg["gcp_project_id"] != "" {
				out["MG_GCP_PROJECT_ID"] = cfg["gcp_project_id"]
			}
		}
	case "azure":
		if cfg["azure_tenant_id"] != "" && cfg["azure_client_id"] != "" && cfg["azure_client_secret"] != "" {
			out["MG_AZ_ENABLED"] = "1"
			out["AZURE_TENANT_ID"] = cfg["azure_tenant_id"]
			out["AZURE_CLIENT_ID"] = cfg["azure_client_id"]
			out["AZURE_CLIENT_SECRET"] = cfg["azure_client_secret"]
			if cfg["azure_subscription_id"] != "" {
				out["AZURE_SUBSCRIPTION_ID"] = cfg["azure_subscription_id"]
			}
			if cfg["azure_resource_uri"] != "" {
				out["MG_AZ_RESOURCE_URI"] = cfg["azure_resource_uri"]
			}
			if cfg["azure_rate_per_series"] != "" {
				out["MG_AZ_RATE"] = cfg["azure_rate_per_series"]
			}
		}
	case "mimir":
		if cfg["mimir_url"] != "" {
			out["MG_MIMIR_ENABLED"] = "1"
			out["MG_MIMIR_URL"] = cfg["mimir_url"]
			if cfg["mimir_tenant_id"] != "" {
				out["MG_MIMIR_TENANT_ID"] = cfg["mimir_tenant_id"]
			}
			if cfg["mimir_token"] != "" {
				out["MG_MIMIR_TOKEN"] = cfg["mimir_token"]
			}
		}
	case "tempo":
		if cfg["tempo_url"] != "" {
			out["MG_TEMPO_ENABLED"] = "1"
			out["MG_TEMPO_URL"] = cfg["tempo_url"]
			if cfg["tempo_tenant_id"] != "" {
				out["MG_TEMPO_TENANT_ID"] = cfg["tempo_tenant_id"]
			}
			if cfg["tempo_token"] != "" {
				out["MG_TEMPO_TOKEN"] = cfg["tempo_token"]
			}
			if cfg["tempo_basic_auth"] != "" {
				out["MG_TEMPO_BASIC_AUTH"] = cfg["tempo_basic_auth"]
			}
			if cfg["tempo_span_attr_guard"] == "1" {
				out["MG_TEMPO_SPAN_ATTR_GUARD"] = "1"
			}
		}
	case "signoz":
		if cfg["signoz_url"] != "" && cfg["signoz_api_key"] != "" {
			out["MG_SIGNOZ_ENABLED"] = "1"
			out["MG_SIGNOZ_URL"] = cfg["signoz_url"]
			out["MG_SIGNOZ_API_KEY"] = cfg["signoz_api_key"]
		}
	}
	return out
}
