package handler

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// IntegrationsHandler manages per-org integration config (Jira auto-create, Slack, etc.).
type IntegrationsHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
}

// NewIntegrationsHandler creates a new IntegrationsHandler.
func NewIntegrationsHandler(db *pgxpool.Pool, log *slog.Logger) *IntegrationsHandler {
	return &IntegrationsHandler{db: db, log: log}
}

// IntegrationConfigResponse is returned to the frontend.
type IntegrationConfigResponse struct {
	Provider string `json:"provider"`
	Enabled  bool   `json:"enabled"`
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
		`SELECT provider, enabled FROM integration_configs WHERE org_id = $1`,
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
		var c IntegrationConfigResponse
		if err := rows.Scan(&c.Provider, &c.Enabled); err != nil {
			continue
		}
		configs = append(configs, c)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("rows iteration error in integrations List", "error", err)
	}

	writeJSON(w, http.StatusOK, configs)
}

// Toggle enables or disables an integration for the authenticated org.
// PUT /api/v1/integrations/{provider}
func (h *IntegrationsHandler) Toggle(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	var req struct {
		Enabled bool `json:"enabled"`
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

	_, err := h.db.Exec(ctx,
		`INSERT INTO integration_configs (org_id, provider, enabled, updated_at)
		 VALUES ($1, $2, $3, NOW())
		 ON CONFLICT (org_id, provider) DO UPDATE SET enabled = $3, updated_at = NOW()`,
		orgID, provider, req.Enabled,
	)
	if err != nil {
		h.log.Error("failed to toggle integration", "error", err, "provider", provider)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "toggle failed"})
		return
	}

	h.log.Info("integration toggled", "org_id", orgID, "provider", provider, "enabled", req.Enabled)

	writeJSON(w, http.StatusOK, IntegrationConfigResponse{
		Provider: provider,
		Enabled:  req.Enabled,
	})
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
