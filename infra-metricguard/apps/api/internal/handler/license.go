package handler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
	"github.com/metricguard/api/internal/model"
)

// LicenseHandler handles license validation requests from the CLI.
type LicenseHandler struct {
	db     DB
	log    *slog.Logger
	signer *license.Signer
	clerk  *integration.ClerkClient
	cr     *crypto.Crypto // envelope crypto for jwt_token at rest (B-1)

	// revocationPageSize is zero in production (the bounded default below) and
	// narrowed only by focused unit tests that exercise multi-page behavior.
	revocationPageSize int
}

// NewLicenseHandler creates a new LicenseHandler.
func NewLicenseHandler(db DB, log *slog.Logger, signer *license.Signer, clerk *integration.ClerkClient, cr *crypto.Crypto) *LicenseHandler {
	return &LicenseHandler{db: db, log: log, signer: signer, clerk: clerk, cr: cr}
}

// maxLicenseBodyBytes caps the request body on the public, unauthenticated
// license endpoints (validate/refresh/activate). The payload is a single key
// plus a couple of short fields, so 4 KiB is generous; the cap keeps these
// pre-auth routes from being a cheap memory/CPU DoS target.
const (
	maxLicenseBodyBytes = 4 << 10
	// A connected token with more than this much signed lifetime remains the
	// current token. Rotating on every refresh would turn an ordinary polling
	// path into an unbounded revocation-snapshot writer.
	licenseRefreshRenewBefore = 7 * 24 * time.Hour
	// Canonical UUID JTIs let one 3,500-entry, max-int64 page remain below the
	// CLI's 512 KiB pre-parse response cap. Together with the client's bounded
	// 64-page walk this covers 224,000 retained revocations.
	revocationSnapshotPageSize = 3500
	// RevocationSnapshotRetainedCapacity is the largest full retained set that
	// the shipped CLI can consume in one bounded 64-page resync. The server's
	// daily retention sweep raises an operator-visible error above this line;
	// pruning younger live tombstones to hide the overflow would be unsafe.
	RevocationSnapshotRetainedCapacity int64 = revocationSnapshotPageSize * 64
)

// Validate checks a license key against the database.
// POST /api/v1/license/validate
func (h *LicenseHandler) Validate(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxLicenseBodyBytes)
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
		if !errors.Is(err, pgx.ErrNoRows) {
			// Transient infra failure — don't tell the CLI its key is invalid
			// (that would look like a credential problem during a DB blip).
			h.log.Error("license validate: db error", "error", err)
			writeJSON(w, http.StatusServiceUnavailable, model.LicenseValidationResponse{
				Valid:   false,
				Message: "service temporarily unavailable",
			})
			return
		}
		h.log.Info("license not found", "key_prefix", safePrefix(req.LicenseKey))
		writeJSON(w, http.StatusOK, model.LicenseValidationResponse{
			Valid:   false,
			Message: "license key not found",
		})
		return
	}

	if legacyKey {
		w.Header().Set("X-MG-Deprecated", "Your license key uses the deprecated mg_pro_* format. Regenerate at metricguard.io/settings (90-day grace period).")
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
			// Audit batch rank=9 — fail CLOSED on a DB error while reading
			// revoked_jwts. The prior `err == nil && revoked` short-circuit
			// silently fell through to Valid:true whenever the EXISTS query
			// failed, so a transient infra blip accepted revoked JWTs for
			// the duration of the outage. Mirrors the line ~86 fail-closed
			// shape (503 ServiceUnavailable + Valid:false) used for the
			// license-key lookup above.
			var revoked bool
			err := h.db.QueryRow(ctx,
				`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`, claims.JTI,
			).Scan(&revoked)
			if err != nil {
				h.log.Error("validate: revoked_jwts EXISTS lookup",
					"error", err,
					"org_id", lic.OrgID,
					"jti_prefix", safePrefix(claims.JTI),
				)
				writeJSON(w, http.StatusServiceUnavailable, model.LicenseValidationResponse{
					Valid:   false,
					Message: "service temporarily unavailable",
				})
				return
			}
			if revoked {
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
		pastDueSince  *time.Time
		graceUntil    *time.Time
		credits       int
		reserved      int
		scanCount     int
		legacyKey     bool
	)
	err := h.db.QueryRow(ctx,
		`SELECT tier, created_at, expires_at, jwt_expires_at, payment_status,
		        past_due_since, grace_until, credits, reserved_credits, scan_count, legacy_key
		 FROM licenses
		 WHERE org_id = $1 AND active = true
		 ORDER BY created_at DESC LIMIT 1`,
		orgID,
	).Scan(&tier, &createdAt, &expiresAt, &jwtExpiresAt, &paymentStatus,
		&pastDueSince, &graceUntil, &credits, &reserved, &scanCount, &legacyKey)

	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			h.log.Error("license info: db error", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
			return
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no active license for org"})
		return
	}

	// Item 9 / BILLING-002: report the effective tier from DB billing state so
	// the dashboard (and the frontend post-checkout tier-check) is sourced from
	// the backend, not lagging Clerk metadata. A past-due/expired-grace
	// Enterprise org is surfaced as its downgraded tier; payment_status is still
	// returned so the UI can prompt to fix billing. stored_tier preserves the
	// raw row value for transparency.
	accessTier := license.AccessTierForActiveLicense(license.Tier(tier))
	effectiveTier := license.EffectiveTier(accessTier, paymentStatus, pastDueSince, graceUntil, time.Now())

	// For Enterprise we surface jwt_expires_at as the renewal date (the JWT
	// is re-issued by the customer.subscription.updated webhook each billing
	// cycle, so it tracks the monthly renewal). For credits we surface the
	// license row expires_at (a fixed 1-year horizon) since credits don't
	// auto-renew.
	displayExpires := expiresAt
	if effectiveTier == license.TierEnterprise && jwtExpiresAt != nil {
		displayExpires = *jwtExpiresAt
	}

	resp := map[string]any{
		"tier":            string(effectiveTier),
		"stored_tier":     tier,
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
	r.Body = http.MaxBytesReader(w, r.Body, maxLicenseBodyBytes)
	var req model.LicenseValidationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.LicenseKey == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "license_key required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("license refresh: begin tx", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
		return
	}
	defer tx.Rollback(ctx)

	var (
		orgID, tier      string
		active           bool
		legacyKey        bool
		expiresAt        time.Time
		paymentStatus    string
		pastDueSince     *time.Time
		graceUntil       *time.Time
		storedJWTEnc     []byte
		storedJWTJTI     string
		storedJWTPresent bool
	)
	err = tx.QueryRow(ctx,
		`SELECT org_id, tier, active, expires_at, legacy_key, payment_status,
		        past_due_since, grace_until, jwt_token_enc,
		        COALESCE(jwt_jti, ''), jwt_token_enc IS NOT NULL
		 FROM licenses
		 WHERE key_hash = $1
		 FOR UPDATE`,
		license.HashKey(req.LicenseKey),
	).Scan(
		&orgID, &tier, &active, &expiresAt, &legacyKey, &paymentStatus,
		&pastDueSince, &graceUntil, &storedJWTEnc, &storedJWTJTI, &storedJWTPresent,
	)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			h.log.Error("license refresh: db error", "error", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
			return
		}
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "license key not found"})
		return
	}
	if !active {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "license deactivated"})
		return
	}
	now := time.Now().UTC()
	if now.After(expiresAt) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "license expired"})
		return
	}

	storedAccessTier := license.AccessTierForActiveLicense(license.Tier(tier))
	effectiveTier := license.EffectiveTier(
		storedAccessTier, paymentStatus, pastDueSince, graceUntil, now,
	)

	// BILLING-002: honor the billing lifecycle via the shared EffectiveTier
	// helper (same definition used by the upload gate + /license/info). It
	// refuses to re-mint Enterprise once a canceled sub's grace window has
	// lapsed (minting a fresh 30-day Enterprise JWT would effectively un-cancel
	// the org until the next sweep) AND once a past-due sub passes the dunning
	// window — closing the "failed Enterprise sub keeps refreshing Enterprise
	// JWTs indefinitely" gap. In-window orgs keep Enterprise (paid-through).
	if effectiveTier != storedAccessTier {
		h.log.Info("license refresh: effective tier downgrade, issuing lower-tier token",
			"org_id", orgID, "from", storedAccessTier, "to", effectiveTier,
			"payment_status", paymentStatus)
	}

	var (
		storedJWT             string
		storedClaims          *license.Claims
		storedRevoked         bool
		revocationGapRecorded bool
	)
	if storedJWTPresent && storedJWTJTI != "" {
		if err := tx.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`,
			storedJWTJTI,
		).Scan(&storedRevoked); err != nil {
			h.log.Error("license refresh: read predecessor revocation", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
			return
		}

		// Verification remains required before returning existing token bytes, but
		// it is no longer required to name/revoke the predecessor. A signer-key
		// rotation or corrupt ciphertext therefore forces a safe rotation instead
		// of permanently wedging refresh and access-removal lifecycle operations.
		storedJWT, err = decodeJWT(h.cr, storedJWTEnc)
		if err == nil {
			storedClaims, err = h.signer.VerifyStoredLicenseJWT(storedJWT, orgID)
		}
		if err == nil && (storedClaims == nil || storedClaims.JTI != storedJWTJTI) {
			err = errors.New("stored jwt identity does not match persisted jti")
		}
		if err != nil {
			h.log.Error("license refresh: stored jwt cannot be reused; rotating from persisted identity",
				"error", err, "org_id", orgID)
			storedClaims = nil
		} else {
			storedExpiry := time.Unix(storedClaims.ExpiresAt, 0).UTC()
			storedNotBeforeValid := storedClaims.NotBefore == 0 || now.Unix() >= storedClaims.NotBefore
			if storedClaims.Tier == effectiveTier &&
				!storedRevoked &&
				storedNotBeforeValid &&
				storedExpiry.After(now.Add(licenseRefreshRenewBefore)) {
				if err := tx.Commit(ctx); err != nil {
					h.log.Error("license refresh: commit token reuse", "error", err, "org_id", orgID)
					writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
					return
				}
				if legacyKey {
					w.Header().Set("X-MG-Deprecated", "Please regenerate your key at metricguard.io/settings — mg_pro_* keys are deprecated")
				}
				writeJSON(w, http.StatusOK, map[string]any{
					"token":      storedJWT,
					"expires_at": storedClaims.ExpiresAt,
					"tier":       string(effectiveTier),
				})
				return
			}
		}
	} else if !storedJWTPresent && storedJWTJTI != "" {
		h.log.Error("license refresh: stored jwt identity exists without ciphertext", "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
		return
	}

	jwt, newJWTJTI, jwtExp, err := h.signer.SignLicenseJWTWithJTI(
		orgID, effectiveTier, 30*24*time.Hour,
	)
	if err != nil {
		h.log.Error("license refresh: signing failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
		return
	}

	// B-1: store the JWT envelope-encrypted.
	jwtEnc, encErr := encodeJWT(h.cr, jwt)
	if encErr != nil {
		h.log.Error("license refresh: encrypt jwt", "error", encErr, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
		return
	}
	tag, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET jwt_token_enc = $1, jwt_jti = $2, jwt_expires_at = $3
		 WHERE org_id = $4 AND active = true`,
		jwtEnc, newJWTJTI, jwtExp, orgID,
	)
	if err != nil || tag.RowsAffected() != 1 {
		h.log.Error("license refresh: persist rotated jwt", "error", err,
			"rows_affected", tag.RowsAffected(), "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
		return
	}

	// The row update precedes the revocation INSERT to preserve the project-wide
	// licenses -> revocation-singleton lock order. An already-revoked stored token
	// (for example after deactivate -> re-enable) keeps its existing tombstone;
	// rotating it must not allocate another snapshot entry.
	if storedJWTPresent || storedJWTJTI != "" {
		reason := "license_refresh_renewal"
		if storedAccessTier != effectiveTier {
			reason = "license_refresh_effective_downgrade"
		} else if storedClaims != nil && storedClaims.Tier != effectiveTier {
			reason = "license_refresh_tier_change"
		}
		revocationGapRecorded, err = revokePersistedLicenseJWTOrRecordGap(
			ctx, tx, orgID, storedJWTJTI, storedJWTPresent, reason,
		)
		if err != nil {
			h.log.Error("license refresh: revoke predecessor", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
			return
		}
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("license refresh: commit rotation", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "service temporarily unavailable"})
		return
	}
	if revocationGapRecorded {
		h.log.Error("license refresh committed with unresolved predecessor revocation gap",
			"org_id", orgID, "reason_code", revocationGapMissingPersistedJTI)
	}

	if legacyKey {
		w.Header().Set("X-MG-Deprecated", "Please regenerate your key at metricguard.io/settings — mg_pro_* keys are deprecated")
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"token":      jwt,
		"expires_at": jwtExp.Unix(),
		"tier":       string(effectiveTier),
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
		oldJWTJTI             string
		oldJWTPresent         bool
		tier                  string
		lastRotatedAt         *time.Time
		revocationGapRecorded bool
	)
	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("regenerate: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// The independently persisted signed JTI is sufficient to revoke the current
	// token. Neither the raw key nor the plaintext JWT needs to be read. Lock the
	// license row before touching the revocation singleton; every writer follows
	// the same licenses -> singleton order to prevent a cross-table deadlock.
	if err := tx.QueryRow(ctx,
		`SELECT COALESCE(jwt_jti, ''), jwt_token_enc IS NOT NULL, tier, last_rotated_at
		 FROM licenses
		 WHERE org_id = $1 AND active = true
		 FOR UPDATE`,
		orgID,
	).Scan(&oldJWTJTI, &oldJWTPresent, &tier, &lastRotatedAt); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no active license for org"})
		return
	}

	// G1-11: enforce the 24h cool-down. An attacker who briefly read
	// the current key cannot weaponise the rotation endpoint to lock
	// the customer out repeatedly.
	if lastRotatedAt != nil {
		elapsed := time.Since(*lastRotatedAt)
		if elapsed < licenseRotationCooldown {
			retry := licenseRotationCooldown - elapsed
			w.Header().Set("Retry-After", strconv.Itoa(int(retry.Seconds())))
			writeError(w, http.StatusTooManyRequests,
				"license_rotation_cooldown",
				"license keys can be rotated at most once per 24 hours",
				"retry_after_s", int(retry.Seconds()),
			)
			return
		}
	}

	jwtTier := license.AccessTierForActiveLicense(license.Tier(tier))
	if !isKnownTier(jwtTier) {
		jwtTier = license.TierCredits
	}
	newKey, err := generateRandomKey(license.PrefixForTier(jwtTier))
	if err != nil {
		h.log.Error("regenerate: key generation", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "key generation failed"})
		return
	}

	jwt, newJWTJTI, jwtExp, err := h.signer.SignLicenseJWTWithJTI(
		orgID, jwtTier, 30*24*time.Hour,
	)
	if err != nil {
		h.log.Error("regenerate: signing", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
		return
	}

	// G4-14: revoke the old JWT's JTI in the same transaction as the key swap.
	// The license row is locked and updated first; the revocation insert then
	// acquires the singleton cursor lock in the project-wide lock order. Without
	// this the old token remained cryptographically valid for up to 30
	// days post-rotation — a stolen CI runner kept access for a month.
	// The CLI's license refresh pulls /api/v1/license/revoked-jtis
	// lazily and rejects any cached token whose JTI is on the list.
	// Single transaction means the rotation + revocation cannot tear.

	// B-1: seal the new JWT.
	jwtEnc, encErr := encodeJWT(h.cr, jwt)
	if encErr != nil {
		h.log.Error("regenerate: encrypt jwt", "error", encErr, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Atomic swap: in a single UPDATE the old credential disappears (LicenseAuth
	// will return 401 for it) and the new one takes effect.
	// B-1: write ONLY key_hash + the encrypted JWT.
	// G1-11: `last_rotated_at` advances on every rotation; the
	// cool-down gate above reads it for the next attempt.
	if _, err := tx.Exec(ctx, `
		UPDATE licenses
		SET key_hash        = $1,
		    jwt_token_enc   = $2,
		    jwt_jti         = $3,
		    jwt_expires_at  = $4,
		    legacy_key      = false,
		    last_rotated_at = NOW()
		WHERE org_id = $5 AND active = true
	`, license.HashKey(newKey), jwtEnc, newJWTJTI, jwtExp, orgID); err != nil {
		h.log.Error("regenerate: update license", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	revocationGapRecorded, err = revokePersistedLicenseJWTOrRecordGap(
		ctx, tx, orgID, oldJWTJTI, oldJWTPresent, "license_rotation",
	)
	if err != nil {
		h.log.Error("regenerate: revoke old jti", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("regenerate: commit tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if revocationGapRecorded {
		h.log.Error("license regeneration committed with unresolved predecessor revocation gap",
			"org_id", orgID, "reason_code", revocationGapMissingPersistedJTI)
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

// RevocationSnapshot publishes an Ed25519-authenticated, frozen-generation page of
// revoked license-JWT JTIs. `since` is a monotonic sequence cursor. The first
// request omits `generation`; the server captures the current successful-
// insert ceiling. Continuation requests send that signed generation back so
// concurrent revocations cannot move the page boundary or cause skips.
//
// Public endpoint: no license auth required because a revoked JTI has no value
// without the matching signed token. The route is IP-rate-limited alongside
// the other public license probes; every response is signed with the existing
// license key and marked no-store.
func (h *LicenseHandler) RevocationSnapshot(w http.ResponseWriter, r *http.Request) {
	pageSize := h.revocationPageSize
	if pageSize <= 0 || pageSize > revocationSnapshotPageSize {
		pageSize = revocationSnapshotPageSize
	}

	since, _, err := strictNonNegativeQuery(r, "since")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_revocation_cursor", err.Error())
		return
	}
	requestedGeneration, hasGeneration, err := strictNonNegativeQuery(r, "generation")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_revocation_generation", err.Error())
		return
	}
	if hasGeneration && since == 0 {
		writeError(w, http.StatusBadRequest, "invalid_revocation_generation",
			"generation is only valid on a continuation page")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var currentGeneration int64
	if err := h.db.QueryRow(ctx,
		`SELECT generation
		 FROM revocation_snapshot_state
		 WHERE singleton = TRUE`,
	).Scan(&currentGeneration); err != nil {
		h.log.Error("revoked_jtis: generation query", "error", err)
		writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
			"revocation snapshot unavailable")
		return
	}
	if currentGeneration < 0 {
		h.log.Error("revoked_jtis: negative stored generation", "generation", currentGeneration)
		writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
			"revocation snapshot unavailable")
		return
	}
	if since > currentGeneration {
		writeError(w, http.StatusConflict, "revocation_cursor_ahead",
			"revocation cursor is ahead of the current generation",
			"current_generation", currentGeneration)
		return
	}

	generation := currentGeneration
	if hasGeneration {
		if requestedGeneration < since {
			writeError(w, http.StatusBadRequest, "invalid_revocation_generation",
				"generation must be greater than or equal to since")
			return
		}
		if requestedGeneration > currentGeneration {
			writeError(w, http.StatusConflict, "revocation_generation_ahead",
				"revocation generation is ahead of the current generation",
				"current_generation", currentGeneration)
			return
		}
		generation = requestedGeneration
	}

	rows, err := h.db.Query(ctx,
		`SELECT jti, sequence FROM revoked_jwts
		 WHERE sequence > $1 AND sequence <= $2
		 ORDER BY sequence ASC, jti ASC
		 LIMIT $3`,
		since, generation, pageSize+1,
	)
	if err != nil {
		h.log.Error("revoked_jtis: query", "error", err)
		writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
			"revocation snapshot unavailable")
		return
	}
	defer rows.Close()

	entries := make([]license.RevocationEntry, 0, min(pageSize+1, 256))
	lastSequence := since
	for rows.Next() {
		var jti string
		var sequence int64
		if err := rows.Scan(&jti, &sequence); err != nil {
			h.log.Error("revoked_jtis: row scan", "error", err)
			writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
				"revocation snapshot unavailable")
			return
		}
		if jti == "" || sequence <= lastSequence || sequence > generation {
			h.log.Error("revoked_jtis: invalid ordered row", "sequence", sequence)
			writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
				"revocation snapshot unavailable")
			return
		}
		entries = append(entries, license.RevocationEntry{JTI: jti, Sequence: sequence})
		lastSequence = sequence
	}
	if err := rows.Err(); err != nil {
		h.log.Error("revoked_jtis: rows iteration", "error", err)
		writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
			"revocation snapshot unavailable")
		return
	}

	complete := len(entries) <= pageSize
	cursor := generation
	if !complete {
		entries = entries[:pageSize]
		cursor = entries[len(entries)-1].Sequence
	}

	snapshotJWT, err := h.signer.SignRevocationSnapshot(
		since, generation, cursor, complete, entries, 0,
	)
	if err != nil {
		h.log.Error("revoked_jtis: signing", "error", err)
		writeError(w, http.StatusInternalServerError, "revocation_snapshot_unavailable",
			"revocation snapshot unavailable")
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, struct {
		SnapshotJWT string `json:"snapshot_jwt"`
	}{
		SnapshotJWT: snapshotJWT,
	})
}

// RevokedJTIs preserves the timestamp-cursor response consumed by released
// clients. New clients use RevocationSnapshot: the two routes cannot share a
// payload because `since` means Unix seconds here and a database sequence in
// the authenticated snapshot protocol.
func (h *LicenseHandler) RevokedJTIs(w http.ResponseWriter, r *http.Request) {
	const maxPerCall = 10000

	var since int64
	if raw := r.URL.Query().Get("since"); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err == nil && parsed >= 0 {
			since = parsed
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	rows, err := h.db.Query(ctx,
		`SELECT jti, revoked_at FROM revoked_jwts
		 WHERE revoked_at > $1
		 ORDER BY revoked_at ASC
		 LIMIT $2`,
		time.Unix(since, 0).UTC(), maxPerCall,
	)
	if err != nil {
		h.log.Error("revoked_jtis_legacy: query", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer rows.Close()

	type entry struct {
		JTI       string `json:"jti"`
		RevokedAt int64  `json:"revoked_at"`
	}
	out := make([]entry, 0, 256)
	newest := since
	for rows.Next() {
		var jti string
		var revokedAt time.Time
		if err := rows.Scan(&jti, &revokedAt); err != nil {
			h.log.Error("revoked_jtis_legacy: row scan", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
		if jti == "" {
			h.log.Error("revoked_jtis_legacy: empty jti")
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
		unix := revokedAt.Unix()
		out = append(out, entry{JTI: jti, RevokedAt: unix})
		if unix > newest {
			newest = unix
		}
	}
	if err := rows.Err(); err != nil {
		h.log.Error("revoked_jtis_legacy: rows iteration", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, struct {
		Revoked   []entry `json:"revoked"`
		Count     int     `json:"count"`
		Newest    int64   `json:"newest"`
		Truncated bool    `json:"truncated"`
	}{
		Revoked: out, Count: len(out), Newest: newest, Truncated: len(out) >= maxPerCall,
	})
}

func strictNonNegativeQuery(r *http.Request, name string) (int64, bool, error) {
	values, ok := r.URL.Query()[name]
	if !ok {
		return 0, false, nil
	}
	if len(values) != 1 || values[0] == "" {
		return 0, true, fmt.Errorf("%s must be one non-negative integer", name)
	}
	value, err := strconv.ParseInt(values[0], 10, 64)
	if err != nil || value < 0 {
		return 0, true, fmt.Errorf("%s must be one non-negative integer", name)
	}
	return value, true, nil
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
