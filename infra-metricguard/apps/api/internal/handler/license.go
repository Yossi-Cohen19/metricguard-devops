package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// LicenseHandler handles license validation requests from the CLI.
type LicenseHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
}

// NewLicenseHandler creates a new LicenseHandler.
func NewLicenseHandler(db *pgxpool.Pool, log *slog.Logger) *LicenseHandler {
	return &LicenseHandler{db: db, log: log}
}

// Validate checks a license key against the database.
// POST /api/v1/license/validate
func (h *LicenseHandler) Validate(w http.ResponseWriter, r *http.Request) {
	var req model.LicenseValidationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, model.LicenseValidationResponse{
			Valid:   false,
			Message: "invalid request body",
		})
		return
	}

	if req.LicenseKey == "" {
		writeJSON(w, http.StatusBadRequest, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license_key is required",
		})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var license model.License
	err := h.db.QueryRow(ctx,
		`SELECT id, key, org_id, tier, expires_at, active, created_at
		 FROM licenses
		 WHERE key = $1`,
		req.LicenseKey,
	).Scan(
		&license.ID, &license.Key, &license.OrgID,
		&license.Tier, &license.ExpiresAt, &license.Active,
		&license.CreatedAt,
	)

	if err != nil {
		h.log.Info("license not found", "key_prefix", safePrefix(req.LicenseKey))
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license key not found",
		})
		return
	}

	if !license.Active {
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license is deactivated",
		})
		return
	}

	if time.Now().After(license.ExpiresAt) {
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license has expired",
		})
		return
	}

	writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
		Valid: true,
		Tier:  license.Tier,
		OrgID: license.OrgID,
	})
}

// safePrefix returns the first 8 chars of a key for logging (avoids leaking full key).
func safePrefix(key string) string {
	if len(key) <= 8 {
		return "***"
	}
	return key[:8] + "..."
}
