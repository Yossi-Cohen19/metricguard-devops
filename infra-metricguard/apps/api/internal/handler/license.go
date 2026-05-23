package handler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
	"github.com/metricguard/api/internal/model"
)

// LicenseHandler handles license validation requests from the CLI.
type LicenseHandler struct {
	db     *pgxpool.Pool
	log    *slog.Logger
	signer *license.Signer
	clerk  *integration.ClerkClient
	cr     *crypto.Crypto // envelope crypto for jwt_token at rest (B-1)
}

// NewLicenseHandler creates a new LicenseHandler.
func NewLicenseHandler(db *pgxpool.Pool, log *slog.Logger, signer *license.Signer, clerk *integration.ClerkClient, cr *crypto.Crypto) *LicenseHandler {
	return &LicenseHandler{db: db, log: log, signer: signer, clerk: clerk, cr: cr}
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

	var lic model.License
	var legacyKey bool
	// B-1: look up by SHA-256(key); the raw key column is no longer read.
	err := h.db.QueryRow(ctx,
		`SELECT id, org_id, tier, expires_at, active, created_at, legacy_key
		 FROM licenses
		 WHERE key_hash = $1`,
		license.HashKey(req.LicenseKey),
	).Scan(
		&lic.ID, &lic.OrgID,
		&lic.Tier, &lic.ExpiresAt, &lic.Active,
		&lic.CreatedAt, &legacyKey,
	)

	if err != nil {
		h.log.Info("license not found", "key_prefix", safePrefix(req.LicenseKey))
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license key not found",
		})
		return
	}

	if legacyKey {
		w.Header().Set("X-MG-Deprecated", "Your license key uses the deprecated mg_pro_* format. Regenerate at dashboard.metricguard.io/settings (90-day grace period).")
	}

	if !lic.Active {
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license is deactivated",
		})
		return
	}

	if time.Now().After(lic.ExpiresAt) {
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license has expired",
		})
		return
	}

	// B-2 (G4 Issue 6): if the caller also presents its signed JWT, enforce the
	// signature + revocation list server-side. A revoked or invalid token is
	// rejected even though the key validated — closing the "leaked JWT used
	// against the API directly" gap. Enforcement is opt-in (the header may be
	// absent for older CLIs) and forward-compatible.
	if bearer := bearerToken(r); bearer != "" {
		claims, verr := h.signer.VerifyLicenseJWT(bearer)
		if verr != nil {
			h.log.Info("validate: presented JWT failed verification", "org_id", lic.OrgID)
			writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
				Valid:   false,
				Message: "license token invalid",
			})
			return
		}
		if claims.JTI != "" {
			var revoked bool
			if err := h.db.QueryRow(ctx,
				`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`, claims.JTI,
			).Scan(&revoked); err == nil && revoked {
				h.log.Info("validate: presented JWT is revoked", "org_id", lic.OrgID)
				writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
					Valid:   false,
					Message: "license token revoked",
				})
				return
			}
		}
	}

	writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
		Valid: true,
		Tier:  lic.Tier,
		OrgID: lic.OrgID,
	})
}

// Info returns the active license summary for the org behind the X-License-Key
// header. Used by the dashboard Settings page to render the Billing section
// (tier label, purchase date, renewal date, payment status). DB is the source
// of truth — Clerk metadata may lag.
//
// GET /api/v1/license/info  (auth: LicenseAuth)
func (h *LicenseHandler) Info(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	var (
		tier          string
		createdAt     time.Time
		expiresAt     time.Time
		jwtExpiresAt  *time.Time
		paymentStatus string
		credits       int
		reserved      int
		scanCount     int
		legacyKey     bool
	)
	err := h.db.QueryRow(ctx,
		`SELECT tier, created_at, expires_at, jwt_expires_at, payment_status,
		        credits, reserved_credits, scan_count, legacy_key
		 FROM licenses
		 WHERE org_id = $1 AND active = true
		 ORDER BY created_at DESC LIMIT 1`,
		orgID,
	).Scan(&tier, &createdAt, &expiresAt, &jwtExpiresAt, &paymentStatus,
		&credits, &reserved, &scanCount, &legacyKey)

	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no active license for org"})
		return
	}

	// For Enterprise we surface jwt_expires_at as the renewal date (the JWT
	// is re-issued by the customer.subscription.updated webhook each billing
	// cycle, so it tracks the monthly renewal). For credits we surface the
	// license row expires_at (a fixed 1-year horizon) since credits don't
	// auto-renew.
	displayExpires := expiresAt
	if license.Tier(tier) == license.TierEnterprise && jwtExpiresAt != nil {
		displayExpires = *jwtExpiresAt
	}

	resp := map[string]any{
		"tier":            tier,
		"purchased_at":    createdAt,
		"expires_at":      displayExpires,
		"license_expires": expiresAt,
		"payment_status":  paymentStatus,
		"credits":         credits,
		"reserved":        reserved,
		"scan_count":      scanCount,
		"legacy_key":      legacyKey,
	}
	if jwtExpiresAt != nil {
		resp["jwt_expires_at"] = jwtExpiresAt
	}
	writeJSON(w, http.StatusOK, resp)
}

// Refresh trades a current license key for a freshly signed JWT. The CLI
// calls this when its cached ~/.metricguard/license.jwt is near or past
// expiry. Body: {"license_key": "mg_basic_..."}.
// POST /api/v1/license/refresh
func (h *LicenseHandler) Refresh(w http.ResponseWriter, r *http.Request) {
	var req model.LicenseValidationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.LicenseKey == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "license_key required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var (
		orgID, tier   string
		active        bool
		legacyKey     bool
		expiresAt     time.Time
		paymentStatus string
		graceUntil    *time.Time
	)
	err := h.db.QueryRow(ctx,
		`SELECT org_id, tier, active, expires_at, legacy_key, payment_status, grace_until
		 FROM licenses WHERE key_hash = $1`,
		license.HashKey(req.LicenseKey),
	).Scan(&orgID, &tier, &active, &expiresAt, &legacyKey, &paymentStatus, &graceUntil)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "license key not found"})
		return
	}
	if !active {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "license deactivated"})
		return
	}
	if time.Now().After(expiresAt) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "license expired"})
		return
	}

	jwtTier := license.Tier(tier)
	switch jwtTier {
	case license.TierCredits, license.TierBasic, license.TierEnterprise:
		// ok
	default:
		// Legacy `pro` and `free` rows map to credits — they keep their old
		// keys until the user regenerates, but receive a credits-tier JWT.
		jwtTier = license.TierCredits
	}

	// G2: honor the grace window. handleSubscriptionDeleted records
	// grace_until + payment_status='canceled' on a cancel-at-period-end and
	// keeps the row on the Enterprise tier until the daily sweeper demotes
	// it. But the row is still tier='enterprise' between cancellation and the
	// next sweep, so refreshing here would mint a fresh 30-day Enterprise JWT
	// and effectively un-cancel the org. Once grace_until has passed, refuse
	// to re-mint Enterprise — issue a credits-tier token instead. (In-grace,
	// i.e. grace_until still in the future, the org keeps Enterprise, which
	// is the intended paid-through-period-end behavior.)
	if jwtTier == license.TierEnterprise && graceUntil != nil && time.Now().After(*graceUntil) {
		h.log.Info("license refresh: enterprise grace lapsed, issuing credits-tier token",
			"org_id", orgID, "payment_status", paymentStatus)
		jwtTier = license.TierCredits
	}

	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, jwtTier, 30*24*time.Hour)
	if err != nil {
		h.log.Error("license refresh: signing failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
		return
	}

	// B-1: store the JWT envelope-encrypted; blank the legacy plaintext column
	// so no new plaintext JWT lands at rest.
	jwtEnc, encErr := encodeJWT(h.cr, jwt)
	if encErr != nil {
		h.log.Error("license refresh: encrypt jwt", "error", encErr, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
		return
	}
	_, _ = h.db.Exec(ctx,
		`UPDATE licenses SET jwt_token_enc = $1, jwt_expires_at = $2 WHERE org_id = $3`,
		jwtEnc, jwtExp, orgID,
	)

	if legacyKey {
		w.Header().Set("X-MG-Deprecated", "Please regenerate your key at dashboard.metricguard.io/settings — mg_pro_* keys are deprecated")
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"token":      jwt,
		"expires_at": jwtExp.Unix(),
		"tier":       string(jwtTier),
	})
}

// licenseRotationCooldown bounds how often the same org can rotate
// its license key. Sized so that a briefly-exfiltrated key (e.g.
// from a CI log) cannot be used to repeatedly lock the legitimate
// customer out; the cool-down also gives the customer's email-
// notification surface (deferred to a future SMTP-integration
// sprint, see deferred_items/s28_issue_08_rotation_visibility.md)
// time to land. (G1-11)
const licenseRotationCooldown = 24 * time.Hour

// Regenerate rotates the license key for the authenticated org. The OLD key is
// invalidated atomically — any CLI still using it returns 401 on the next call.
// A new JWT is signed and persisted, and Clerk org metadata is updated so the
// dashboard sees the new key without a refresh.
//
// POST /api/v1/license/regenerate
//
// Auth: requires the LicenseAuth middleware to have set org_id in context;
// the regenerate request must come from a user who currently holds a valid
// key for that org. G1-11: one rotation per org per 24h via the new
// `licenses.last_rotated_at` column (migration 013). G1-12: the
// route is in `auditedPaths` so every rotation produces a structured
// `audit` event.
func (h *LicenseHandler) Regenerate(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var (
		oldJWTEnc     []byte
		tier          string
		lastRotatedAt *time.Time
	)
	// B-1: neither the raw key nor the plaintext JWT is read. The JWT is read
	// from the encrypted column only so its JTI can be revoked.
	if err := h.db.QueryRow(ctx,
		`SELECT jwt_token_enc, tier, last_rotated_at FROM licenses WHERE org_id = $1 AND active = true`,
		orgID,
	).Scan(&oldJWTEnc, &tier, &lastRotatedAt); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no active license for org"})
		return
	}
	oldJWT := decodeJWT(h.cr, oldJWTEnc, "")

	// G1-11: enforce the 24h cool-down. An attacker who briefly read
	// the current key cannot weaponise the rotation endpoint to lock
	// the customer out repeatedly.
	if lastRotatedAt != nil {
		elapsed := time.Since(*lastRotatedAt)
		if elapsed < licenseRotationCooldown {
			retry := licenseRotationCooldown - elapsed
			w.Header().Set("Retry-After", strconv.Itoa(int(retry.Seconds())))
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"error":         "license_rotation_cooldown",
				"message":       "license keys can be rotated at most once per 24 hours",
				"retry_after_s": int(retry.Seconds()),
			})
			return
		}
	}

	newKey, err := generateRandomKey(license.PrefixForTier(license.Tier(tier)))
	if err != nil {
		h.log.Error("regenerate: key generation", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "key generation failed"})
		return
	}

	jwtTier := license.Tier(tier)
	if !isKnownTier(jwtTier) {
		jwtTier = license.TierCredits
	}
	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, jwtTier, 30*24*time.Hour)
	if err != nil {
		h.log.Error("regenerate: signing", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
		return
	}

	// G4-14: revoke the old JWT's JTI before swapping keys. Without
	// this the old token remained cryptographically valid for up to 30
	// days post-rotation — a stolen CI runner kept access for a month.
	// The CLI's license refresh pulls /api/v1/license/revoked-jtis
	// lazily and rejects any cached token whose JTI is on the list.
	// Single transaction so the rotation + revocation cannot tear.
	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("regenerate: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	if oldJTI, _ := license.ExtractJTI(oldJWT); oldJTI != "" {
		if _, err := tx.Exec(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ($1, $2, 'license_rotation')
			 ON CONFLICT (jti) DO NOTHING`,
			oldJTI, orgID,
		); err != nil {
			h.log.Error("regenerate: revoke old jti", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
	}

	// B-1: seal the new JWT; blank the legacy plaintext jwt_token.
	jwtEnc, encErr := encodeJWT(h.cr, jwt)
	if encErr != nil {
		h.log.Error("regenerate: encrypt jwt", "error", encErr, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Atomic swap: in a single UPDATE the old credential disappears (LicenseAuth
	// will return 401 for it) and the new one takes effect.
	// B-1: write ONLY key_hash + the encrypted JWT — no plaintext key/jwt_token.
	// G1-11: `last_rotated_at` advances on every rotation; the
	// cool-down gate above reads it for the next attempt.
	if _, err := tx.Exec(ctx, `
		UPDATE licenses
		SET key_hash        = $1,
		    jwt_token_enc   = $2,
		    jwt_expires_at  = $3,
		    legacy_key      = false,
		    last_rotated_at = NOW()
		WHERE org_id = $4 AND active = true
	`, license.HashKey(newKey), jwtEnc, jwtExp, orgID); err != nil {
		h.log.Error("regenerate: update license", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("regenerate: commit tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Best-effort Clerk metadata sync — failure here doesn't roll back the
	// rotation, but the user may need to refresh the dashboard.
	if h.clerk != nil {
		if err := h.clerk.UpdateOrgLicenseKey(orgID, newKey); err != nil {
			h.log.Warn("regenerate: clerk sync failed", "error", err, "org_id", orgID)
		}
	}

	// B-1: the old raw key is no longer read from the DB, so only the new
	// key's prefix is logged (the old credential is identified by org_id).
	h.log.Info("license regenerated",
		"org_id", orgID,
		"new_key_prefix", safePrefix(newKey),
		"actor_ip", r.RemoteAddr,
	)

	writeJSON(w, http.StatusOK, map[string]any{
		"key":            newKey,
		"tier":           string(jwtTier),
		"jwt_expires_at": jwtExp.Unix(),
	})
}

// RevokedJTIs publishes the list of revoked license-JWT jtis that the
// CLI verifier consults on each license refresh. G4 Issue 14.
//
// Query string: `?since=<unix-ts>` returns rows with revoked_at >
// since (defaults to 0 — full list). Result is capped at 10k entries
// per call; CLI is expected to call repeatedly with the latest
// returned timestamp until the page returns fewer than the cap.
//
// Public endpoint: no license auth required. The revocation list is
// itself a signal — a customer rotating a key proves they intend to
// invalidate the old one, and listing the jti has no value to an
// attacker who doesn't already hold the matching token.
func (h *LicenseHandler) RevokedJTIs(w http.ResponseWriter, r *http.Request) {
	const maxPerCall = 10000

	var since int64
	if s := r.URL.Query().Get("since"); s != "" {
		// best-effort parse; invalid value falls back to 0
		fmt.Sscanf(s, "%d", &since)
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	sinceTS := time.Unix(since, 0).UTC()
	rows, err := h.db.Query(ctx,
		`SELECT jti, revoked_at FROM revoked_jwts
		 WHERE revoked_at > $1
		 ORDER BY revoked_at ASC
		 LIMIT $2`,
		sinceTS, maxPerCall,
	)
	if err != nil {
		h.log.Error("revoked_jtis: query", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer rows.Close()

	type entry struct {
		JTI       string `json:"jti"`
		RevokedAt int64  `json:"revoked_at"`
	}
	out := make([]entry, 0, 256)
	var newest int64 = since
	for rows.Next() {
		var jti string
		var ts time.Time
		if err := rows.Scan(&jti, &ts); err != nil {
			continue
		}
		out = append(out, entry{JTI: jti, RevokedAt: ts.Unix()})
		if u := ts.Unix(); u > newest {
			newest = u
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"revoked":   out,
		"count":     len(out),
		"newest":    newest,
		"truncated": len(out) >= maxPerCall,
	})
}

// generateRandomKey returns prefix + 40 hex chars (20 random bytes).
func generateRandomKey(prefix string) (string, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return prefix + hex.EncodeToString(b), nil
}

func isKnownTier(t license.Tier) bool {
	switch t {
	case license.TierBasic, license.TierCredits, license.TierEnterprise:
		return true
	}
	return false
}

// bearerToken extracts a JWT from an `Authorization: Bearer <token>` header,
// returning "" when absent or malformed. B-2: lets /license/validate
// optionally enforce the revoked-JTI list against a presented license JWT.
func bearerToken(r *http.Request) string {
	h := strings.TrimSpace(r.Header.Get("Authorization"))
	const prefix = "Bearer "
	if len(h) > len(prefix) && strings.EqualFold(h[:len(prefix)], prefix) {
		return strings.TrimSpace(h[len(prefix):])
	}
	return ""
}

// safePrefix returns the first 8 chars of a key for logging (avoids leaking full key).
func safePrefix(key string) string {
	key = strings.TrimSpace(key)
	if len(key) <= 8 {
		return "***"
	}
	return key[:8] + "..."
}
