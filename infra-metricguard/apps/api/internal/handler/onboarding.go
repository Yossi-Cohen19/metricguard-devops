package handler

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"encoding/hex"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
)

// OnboardingHandler manages first-login provisioning.
type OnboardingHandler struct {
	db      *pgxpool.Pool
	log     *slog.Logger
	clerk   *integration.ClerkClient
	founder *integration.FounderAlerts
	signer  *license.Signer
}

// NewOnboardingHandler creates a new OnboardingHandler.
func NewOnboardingHandler(db *pgxpool.Pool, log *slog.Logger, clerk *integration.ClerkClient, founder *integration.FounderAlerts, signer *license.Signer) *OnboardingHandler {
	return &OnboardingHandler{db: db, log: log, clerk: clerk, founder: founder, signer: signer}
}

// ProvisionOrg creates a free-tier license for a new organization.
// POST /api/v1/orgs/provision
//
// Accepts two payload formats:
//  1. Direct: {"org_id": "org_...", "org_name": "..."}
//  2. Clerk webhook: {"type": "organization.created", "data": {"id": "org_...", "name": "..."}}
func (h *OnboardingHandler) ProvisionOrg(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read body"})
		return
	}

	var orgID, orgName string

	// Try to detect Clerk webhook format vs direct format
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(body, &raw); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON"})
		return
	}

	if _, hasType := raw["type"]; hasType {
		// Clerk webhook format: {"type": "organization.created", "data": {"id": "org_...", "name": "..."}}
		var webhook struct {
			Type string `json:"type"`
			Data struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"data"`
		}
		if err := json.Unmarshal(body, &webhook); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid webhook payload"})
			return
		}
		orgID = webhook.Data.ID
		orgName = webhook.Data.Name
		h.log.Info("received Clerk webhook", "type", webhook.Type, "org_id", orgID)
	} else {
		// Direct format: {"org_id": "org_...", "org_name": "..."}
		var direct struct {
			OrgID   string `json:"org_id"`
			OrgName string `json:"org_name"`
		}
		if err := json.Unmarshal(body, &direct); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
			return
		}
		orgID = direct.OrgID
		orgName = direct.OrgName
	}

	_ = orgName // orgName reserved for future use

	if orgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id is required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	// Check if license already exists for this org
	var exists bool
	if err := h.db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM licenses WHERE org_id = $1)`, orgID).Scan(&exists); err != nil {
		h.log.Error("failed to check license existence", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "database error"})
		return
	}

	if exists {
		// Backfill: ensure the license key is in Clerk metadata (may be missing for pre-fix orgs)
		var existingKey string
		if err := h.db.QueryRow(ctx, `SELECT key FROM licenses WHERE org_id = $1`, orgID).Scan(&existingKey); err == nil {
			if err := h.clerk.UpdateOrgLicenseKey(orgID, existingKey); err != nil {
				h.log.Warn("failed to backfill license key to Clerk metadata", "error", err, "org_id", orgID)
			}
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"status":  "already_provisioned",
			"message": "organization already has a license",
		})
		return
	}

	// New v1.1+ signups land on the credits tier with 0 credits and an
	// `mg_basic_*` API key. The CLI refuses to scan until the user buys
	// credits or upgrades to Enterprise — there is no free scanning.
	licenseKey, err := generateLicenseKey("mg_basic_")
	if err != nil {
		h.log.Error("failed to generate license key", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "key generation failed"})
		return
	}

	// Sign a 30-day JWT for the credits tier so the CLI can validate offline
	// once the user has bought credits (the CLI still calls /credits/reserve
	// per scan; the JWT only proves entitlement and tier).
	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, license.TierCredits, 30*24*time.Hour)
	if err != nil {
		h.log.Error("failed to sign credits JWT", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "license signing failed"})
		return
	}

	_, err = h.db.Exec(ctx,
		`INSERT INTO licenses (key, org_id, org_name, tier, expires_at, active, scan_limit, scan_count, credits, jwt_token, jwt_expires_at)
		 VALUES ($1, $2, $3, 'credits', $4, true, 0, 0, 0, $5, $6)`,
		licenseKey, orgID, orgName, time.Now().AddDate(1, 0, 0), jwt, jwtExp,
	)
	if err != nil {
		h.log.Error("failed to provision org", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}

	// Atomically sync tier="credits" + license key to Clerk metadata in a
	// single PATCH. Without the tier field, the BillingSection falls back to
	// "Free" — which doesn't exist in the v1.1+ business model.
	if err := h.clerk.UpdateOrgOnUpgrade(orgID, "credits", "", licenseKey); err != nil {
		h.log.Warn("failed to write tier+license key to Clerk metadata (DB is source of truth)", "error", err, "org_id", orgID)
	}

	h.log.Info("org provisioned on credits tier", "org_id", orgID)

	go h.founder.NotifyNewOrg(orgID)

	writeJSON(w, http.StatusCreated, map[string]any{
		"status":      "provisioned",
		"license_key": licenseKey,
		"tier":        "credits",
		"credits":     0,
	})
}

func generateLicenseKey(prefix string) (string, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return prefix + hex.EncodeToString(b), nil
}
