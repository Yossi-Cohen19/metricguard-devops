package handler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
)

// OnboardingHandler manages first-login provisioning.
type OnboardingHandler struct {
	db    *pgxpool.Pool
	log   *slog.Logger
	clerk *integration.ClerkClient
}

// NewOnboardingHandler creates a new OnboardingHandler.
func NewOnboardingHandler(db *pgxpool.Pool, log *slog.Logger, clerk *integration.ClerkClient) *OnboardingHandler {
	return &OnboardingHandler{db: db, log: log, clerk: clerk}
}

// ProvisionOrg creates a free-tier license for a new organization.
// POST /api/v1/orgs/provision
func (h *OnboardingHandler) ProvisionOrg(w http.ResponseWriter, r *http.Request) {
	var req struct {
		OrgID   string `json:"org_id"`
		OrgName string `json:"org_name"`
	}

	if err := decodeJSON(r, &req); err != nil || req.OrgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id is required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	// Check if license already exists for this org
	var exists bool
	if err := h.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM licenses WHERE org_id = $1)`, req.OrgID).Scan(&exists); err != nil {
		h.log.Error("failed to check license existence", "error", err, "org_id", req.OrgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "database error"})
		return
	}

	if exists {
		// Backfill: ensure the license key is in Clerk metadata (may be missing for pre-fix orgs)
		var existingKey string
		if err := h.db.QueryRow(ctx, `SELECT key FROM licenses WHERE org_id = $1`, req.OrgID).Scan(&existingKey); err == nil {
			if err := h.clerk.UpdateOrgLicenseKey(req.OrgID, existingKey); err != nil {
				h.log.Warn("failed to backfill license key to Clerk metadata", "error", err, "org_id", req.OrgID)
			}
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"status":  "already_provisioned",
			"message": "organization already has a license",
		})
		return
	}

	// Generate a unique license key
	licenseKey, err := generateLicenseKey()
	if err != nil {
		h.log.Error("failed to generate license key", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "key generation failed"})
		return
	}

	// Create free-tier license (expires in 100 years — effectively permanent until upgraded)
	_, err = h.db.Exec(ctx,
		`INSERT INTO licenses (key, org_id, tier, expires_at, active, scan_limit, scan_count)
		 VALUES ($1, $2, 'free', $3, true, 10, 0)`,
		licenseKey, req.OrgID, time.Now().AddDate(100, 0, 0),
	)
	if err != nil {
		h.log.Error("failed to provision org", "error", err, "org_id", req.OrgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}

	// Store the license key in Clerk org metadata so the frontend can read it
	if err := h.clerk.UpdateOrgLicenseKey(req.OrgID, licenseKey); err != nil {
		h.log.Warn("failed to write license key to Clerk metadata (DB is source of truth)", "error", err, "org_id", req.OrgID)
	}

	h.log.Info("org provisioned with free tier", "org_id", req.OrgID)

	writeJSON(w, http.StatusCreated, map[string]any{
		"status":      "provisioned",
		"license_key": licenseKey,
		"tier":        "free",
		"scan_limit":  10,
	})
}

func generateLicenseKey() (string, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "mg_free_" + hex.EncodeToString(b), nil
}
