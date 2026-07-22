package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/metricguard/api/internal/license"
)

// Phase 5 Batch D (P5-ADMIN-010/011/012): founder super-admin MUTATIONS.
//
// Every mutation here is wrapped in the same safety envelope:
//   - AdminGuard (X-Admin-User-ID + X-Admin-Secret) gates the route.
//   - A client-minted action_id is claimed in admin_audit_log (UNIQUE) inside
//     the mutation transaction → exactly-once (double-click / proxy retry is a
//     no-op).
//   - A free-text reason is required (P5-ADMIN-011) and recorded with the
//     before/after safe state (P5-ADMIN-012), in the SAME transaction as the
//     change, so the audit row and the mutation commit or roll back together.

const maxAdminMutationBody = 16 << 10 // 16 KiB

// validateMutationCommon checks the fields every admin mutation requires. Pure
// (no DB) so it is unit-tested directly.
func validateMutationCommon(actionID, reason string) error {
	if strings.TrimSpace(actionID) == "" {
		return errors.New("action_id required")
	}
	// action_id is a client-minted idempotency key (a UUID). Bound its length
	// so it can't be abused as an unbounded write into the unique index.
	if n := len(actionID); n < 8 || n > 100 {
		return errors.New("action_id must be 8-100 characters")
	}
	if strings.TrimSpace(reason) == "" {
		return errors.New("reason required")
	}
	if len(reason) > 1000 {
		return errors.New("reason must be <= 1000 characters")
	}
	return nil
}

// claimAdminAction inserts the audit row using action_id as the idempotency
// key. Returns claimed=false (no error) when the action_id was already used —
// the caller treats that as an idempotent no-op and rolls the transaction back.
func claimAdminAction(ctx context.Context, tx pgx.Tx, actionID, actor, orgID, action, reason string, before, after []byte) (bool, error) {
	var id string
	err := tx.QueryRow(ctx, `
		INSERT INTO admin_audit_log
			(action_id, actor_user_id, org_id, action, reason, before_state, after_state)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (action_id) DO NOTHING
		RETURNING id`,
		actionID, actor, orgID, action, reason, before, after,
	).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func jsonState(v map[string]any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// --- Disable / re-enable an org (P5-ADMIN-010) ---

type setActiveRequest struct {
	ActionID string `json:"action_id"`
	Reason   string `json:"reason"`
	Active   bool   `json:"active"`
}

// SetOrgActive flips licenses.active. active=false immediately downgrades the
// org everywhere (validate/tier/credits gates all require active=true).
//
// POST /api/v1/admin/orgs/{org_id}/set-active  {action_id, reason, active}
func (h *AdminHandler) SetOrgActive(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "org_id")
	if orgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id required"})
		return
	}
	var req setActiveRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAdminMutationBody)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}
	if err := validateMutationCommon(req.ActionID, req.Reason); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	actor := r.Header.Get("X-Admin-User-ID")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	var (
		curActive              bool
		currentJWTJTI          string
		currentJWTTokenPresent bool
		revocationGapRecorded  bool
	)
	err = tx.QueryRow(ctx,
		`SELECT active, COALESCE(jwt_jti, ''), jwt_token_enc IS NOT NULL
		 FROM licenses WHERE org_id = $1 FOR UPDATE`,
		orgID,
	).Scan(&curActive, &currentJWTJTI, &currentJWTTokenPresent)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "org not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	before := jsonState(map[string]any{"active": curActive})
	after := jsonState(map[string]any{"active": req.Active})
	claimed, err := claimAdminAction(ctx, tx, req.ActionID, actor, orgID, "org.set_active", req.Reason, before, after)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !claimed {
		// Idempotent replay: this action_id already applied. Roll back (no
		// change) and report success without re-applying.
		writeJSON(w, http.StatusOK, map[string]any{"applied": false, "already_applied": true, "active": curActive})
		return
	}

	tag, err := tx.Exec(ctx, `UPDATE licenses SET active = $1 WHERE org_id = $2`, req.Active, orgID)
	if err != nil || tag.RowsAffected() != 1 {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !req.Active {
		revocationGapRecorded, err = revokePersistedLicenseJWTOrRecordGap(
			ctx, tx, orgID, currentJWTJTI, currentJWTTokenPresent, "admin_deactivated",
		)
		if err != nil {
			h.log.Error("admin set-active: revoke stored jwt failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}
	if revocationGapRecorded {
		h.log.Error("admin deactivation committed with unresolved predecessor revocation gap",
			"org_id", orgID, "reason_code", revocationGapMissingPersistedJTI)
	}
	h.log.Info("admin mutation applied", "action", "org.set_active", "org_id", orgID, "active", req.Active)
	writeJSON(w, http.StatusOK, map[string]any{"applied": true, "active": req.Active})
}

// --- Grant / revoke credits (P5-ADMIN-006/010) ---

const maxCreditAdjustment = 1_000_000

// validateCreditDelta bounds the credit adjustment. Pure (unit-tested).
func validateCreditDelta(delta int) error {
	if delta == 0 {
		return errors.New("delta must be non-zero")
	}
	if delta > maxCreditAdjustment || delta < -maxCreditAdjustment {
		return fmt.Errorf("delta out of range (|delta| <= %d)", maxCreditAdjustment)
	}
	return nil
}

type adjustCreditsRequest struct {
	ActionID string `json:"action_id"`
	Reason   string `json:"reason"`
	Delta    int    `json:"delta"` // positive = grant, negative = revoke
}

// AdjustOrgCredits grants (delta>0) or revokes (delta<0) credits. Revoke floors
// at 0. Mirrors the coupon-redeem credit tx shape.
//
// POST /api/v1/admin/orgs/{org_id}/adjust-credits  {action_id, reason, delta}
func (h *AdminHandler) AdjustOrgCredits(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "org_id")
	if orgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id required"})
		return
	}
	var req adjustCreditsRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAdminMutationBody)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}
	if err := validateMutationCommon(req.ActionID, req.Reason); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateCreditDelta(req.Delta); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	actor := r.Header.Get("X-Admin-User-ID")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// Lock BOTH credits and reserved_credits — a revoke must not drop the
	// wallet below the credits the org has reserved for in-flight scans.
	var curCredits, curReserved int
	err = tx.QueryRow(ctx,
		`SELECT credits, reserved_credits FROM licenses WHERE org_id = $1 FOR UPDATE`,
		orgID).Scan(&curCredits, &curReserved)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "org not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// A revoke floors at reserved_credits so the invariant
	// `credits >= reserved_credits` (available = credits - reserved >= 0) holds
	// while scans are mid-reservation; otherwise the next reservation
	// completion (`credits = credits - 1`) would violate the credits >= 0
	// CHECK. A grant is never floored. effective_delta reports what actually
	// applied when a revoke was partially absorbed by the reserved floor.
	floor := curReserved
	if floor < 0 {
		floor = 0
	}
	newCredits := curCredits + req.Delta
	if req.Delta < 0 && newCredits < floor {
		newCredits = floor
	}
	if newCredits < 0 {
		newCredits = 0
	}
	effectiveDelta := newCredits - curCredits

	before := jsonState(map[string]any{"credits": curCredits, "reserved_credits": curReserved})
	after := jsonState(map[string]any{
		"credits": newCredits, "reserved_credits": curReserved,
		"requested_delta": req.Delta, "effective_delta": effectiveDelta,
	})
	claimed, err := claimAdminAction(ctx, tx, req.ActionID, actor, orgID, "org.adjust_credits", req.Reason, before, after)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !claimed {
		writeJSON(w, http.StatusOK, map[string]any{"applied": false, "already_applied": true, "credits": curCredits})
		return
	}

	if _, err := tx.Exec(ctx, `UPDATE licenses SET credits = $1 WHERE org_id = $2`, newCredits, orgID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}
	h.log.Info("admin mutation applied", "action", "org.adjust_credits", "org_id", orgID,
		"requested_delta", req.Delta, "effective_delta", effectiveDelta)
	writeJSON(w, http.StatusOK, map[string]any{
		"applied": true, "credits": newCredits,
		"requested_delta": req.Delta, "effective_delta": effectiveDelta,
	})
}

// --- Grant license / set entitlement tier (P5-ADMIN-005/010) ---

var grantableTiers = map[string]bool{"enterprise": true, "credits": true}

// validateLicenseTier checks the tier is one we allow an admin to grant. Pure.
func validateLicenseTier(tier string) error {
	if !grantableTiers[tier] {
		return errors.New("tier must be one of: enterprise, credits")
	}
	return nil
}

func adminGrantAccessTier(tier string) license.Tier {
	return license.AccessTierForActiveLicense(license.Tier(tier))
}

func clerkLicenseKeyMatchesTier(rawKey, tier string) bool {
	return strings.HasPrefix(
		strings.TrimSpace(rawKey),
		license.PrefixForTier(adminGrantAccessTier(tier)),
	)
}

func shouldRotateAdminLicenseKey(currentTier, targetTier, clerkKey string, canRotate bool) bool {
	if !canRotate {
		return false
	}
	if currentTier != targetTier {
		return true
	}
	return !clerkLicenseKeyMatchesTier(clerkKey, targetTier)
}

type grantLicenseRequest struct {
	ActionID string `json:"action_id"`
	Reason   string `json:"reason"`
	Tier     string `json:"tier"`
}

// GrantLicense sets an org's license tier (and ensures active=true). ProGuard
// reads the tier from the DB (tier.go), so the entitlement takes effect on the
// org's next request — no JWT re-issue needed. Reversible (grant a lower tier).
//
// POST /api/v1/admin/orgs/{org_id}/grant-license  {action_id, reason, tier}
func (h *AdminHandler) GrantLicense(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "org_id")
	if orgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id required"})
		return
	}
	var req grantLicenseRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAdminMutationBody)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}
	if err := validateMutationCommon(req.ActionID, req.Reason); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	req.Tier = strings.ToLower(strings.TrimSpace(req.Tier))
	if err := validateLicenseTier(req.Tier); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	actor := r.Header.Get("X-Admin-User-ID")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var (
		previousClerkTier             string
		previousClerkStripeCustomerID string
		previousClerkKey              string
		previousClerkRestorationKey   string
	)

	tx, err := h.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	var curTier string
	var curActive bool
	var oldJWTJTI string
	var oldJWTTokenPresent bool
	var curKeyHash []byte
	var stripeCustomerID string
	err = tx.QueryRow(ctx, `
		SELECT tier, active, COALESCE(jwt_jti, ''), jwt_token_enc IS NOT NULL,
		       key_hash, COALESCE(stripe_customer_id, '')
		FROM licenses
		WHERE org_id = $1
		FOR UPDATE`,
		orgID,
	).Scan(
		&curTier, &curActive, &oldJWTJTI, &oldJWTTokenPresent,
		&curKeyHash, &stripeCustomerID,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "org not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if h.clerk != nil {
		meta, err := h.clerk.GetOrgMetadata(orgID)
		if err != nil {
			h.log.Error("admin grant-license: clerk metadata read failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "clerk metadata unavailable"})
			return
		}
		previousClerkTier, _ = meta.PublicMetadata["tier"].(string)
		previousClerkStripeCustomerID, _ = meta.PublicMetadata["stripe_customer_id"].(string)
		privateKey, _ := meta.PrivateMetadata["metricguard_license_key"].(string)
		legacyPublicKey, _ := meta.PublicMetadata["metricguard_license_key"].(string)
		// Only a raw key that matches the locked DB key_hash is authoritative.
		// Prefer the private field, but accept the source-audited legacy public
		// location so compensation cannot erase the customer's sole usable key.
		if privateKey != "" && bytes.Equal(license.HashKey(privateKey), curKeyHash) {
			previousClerkKey = privateKey
		} else if legacyPublicKey != "" && bytes.Equal(license.HashKey(legacyPublicKey), curKeyHash) {
			previousClerkKey = legacyPublicKey
		}
		previousClerkRestorationKey = previousClerkKey
		if previousClerkRestorationKey == "" {
			// If Clerk was already inconsistent with the DB, preserve its prior raw
			// metadata value as a last-resort snapshot. A DB-bound key always wins,
			// including a legacy public key over a stale private value.
			previousClerkRestorationKey = privateKey
			if previousClerkRestorationKey == "" {
				previousClerkRestorationKey = legacyPublicKey
			}
		}
	}

	canRotateKey := h.signer != nil && h.cr != nil && h.clerk != nil
	rotateKey := shouldRotateAdminLicenseKey(curTier, req.Tier, previousClerkKey, canRotateKey)
	targetTier := adminGrantAccessTier(req.Tier)
	keyPrefix := license.PrefixForTier(targetTier)

	before := jsonState(map[string]any{"tier": curTier, "active": curActive})
	after := jsonState(map[string]any{
		"tier": req.Tier, "active": true,
		"license_key_rotated": rotateKey, "license_key_prefix": keyPrefix,
	})
	claimed, err := claimAdminAction(ctx, tx, req.ActionID, actor, orgID, "org.grant_license", req.Reason, before, after)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !claimed {
		writeJSON(w, http.StatusOK, map[string]any{"applied": false, "already_applied": true, "tier": curTier})
		return
	}

	newKey := previousClerkKey
	var (
		jwtExp                time.Time
		newJWTJTI             string
		revocationGapRecorded bool
	)
	if rotateKey {
		newKey, err = generateLicenseKey(keyPrefix)
		if err != nil {
			h.log.Error("admin grant-license: key generation failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "key generation failed"})
			return
		}
		jwt, signedJTI, exp, err := h.signer.SignLicenseJWTWithJTI(
			orgID, targetTier, 30*24*time.Hour,
		)
		if err != nil {
			h.log.Error("admin grant-license: signing failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "signing failed"})
			return
		}
		jwtExp = exp
		newJWTJTI = signedJTI
		jwtEnc, err := encodeJWT(h.cr, jwt)
		if err != nil {
			h.log.Error("admin grant-license: encrypt jwt failed", "error", err, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
		if _, err := tx.Exec(ctx, `
			UPDATE licenses
			SET tier = $1,
			    active = true,
			    key_hash = $2,
			    jwt_token_enc = $3,
			    jwt_jti = $4,
			    jwt_expires_at = $5,
			    legacy_key = false,
			    last_rotated_at = NOW()
			WHERE org_id = $6`,
			req.Tier, license.HashKey(newKey), jwtEnc, newJWTJTI, jwtExp, orgID,
		); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
	} else {
		if _, err := tx.Exec(ctx, `UPDATE licenses SET tier = $1, active = true WHERE org_id = $2`, req.Tier, orgID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
	}

	clerkPatchAttempted := false
	rollbackBeforeClerk := func() {
		rollbackCtx, rollbackCancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = tx.Rollback(rollbackCtx)
		rollbackCancel()
	}
	restoreClerk := func() {
		if !clerkPatchAttempted {
			return
		}
		if previousClerkRestorationKey != "" || previousClerkTier != "" || previousClerkStripeCustomerID != "" {
			if restoreErr := h.clerk.UpdateOrgOnUpgrade(
				orgID,
				previousClerkTier,
				previousClerkStripeCustomerID,
				previousClerkRestorationKey,
			); restoreErr != nil {
				h.log.Error("admin grant-license: failed to restore Clerk metadata after DB failure", "error", restoreErr, "org_id", orgID)
			}
		} else if rotateKey {
			if restoreErr := h.clerk.UpdateOrgLicenseKey(orgID, ""); restoreErr != nil {
				h.log.Error("admin grant-license: failed to clear Clerk key after DB failure", "error", restoreErr, "org_id", orgID)
			}
		}
	}
	// Interim consistency seam: Clerk remains inside the transaction so a failed
	// PATCH rolls the DB change back. It runs before the revocation INSERT,
	// however, so its network latency holds only this org's license-row lock and
	// never the global revocation-snapshot singleton. A durable outbox would
	// remove the remaining external-call-in-transaction window.
	if h.clerk != nil {
		clerkStripeCustomerID := stripeCustomerID
		if req.Tier == "credits" {
			clerkStripeCustomerID = ""
		}
		// A transport error can be outcome-ambiguous: Clerk may have applied the
		// PATCH before the response was lost. Mark the attempt before sending so
		// every error path performs bounded restoration after releasing DB locks.
		clerkPatchAttempted = true
		if err := h.clerk.UpdateOrgOnUpgrade(orgID, req.Tier, clerkStripeCustomerID, newKey); err != nil {
			h.log.Error("admin grant-license: clerk metadata update failed", "error", err, "org_id", orgID)
			rollbackBeforeClerk()
			restoreClerk()
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "clerk metadata update failed"})
			return
		}
	}
	if rotateKey {
		revocationGapRecorded, err = revokePersistedLicenseJWTOrRecordGap(
			ctx, tx, orgID, oldJWTJTI, oldJWTTokenPresent, "admin_tier_grant",
		)
		if err != nil {
			h.log.Error("admin grant-license: revoke old jti failed", "error", err, "org_id", orgID)
			// The trigger may already hold the singleton even when the INSERT
			// fails. Release DB locks before making the compensating network call.
			rollbackBeforeClerk()
			restoreClerk()
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		// Commit errors normally close pgx transactions, but explicitly release
		// any remaining transaction state before the compensating network call.
		rollbackBeforeClerk()
		restoreClerk()
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}
	if revocationGapRecorded {
		h.log.Error("admin tier rotation committed with unresolved predecessor revocation gap",
			"org_id", orgID, "reason_code", revocationGapMissingPersistedJTI)
	}
	h.log.Info("admin mutation applied", "action", "org.grant_license", "org_id", orgID,
		"tier", req.Tier, "license_key_rotated", rotateKey, "clerk_synced", clerkPatchAttempted)
	writeJSON(w, http.StatusOK, map[string]any{
		"applied": true, "tier": req.Tier,
		"license_key_rotated": rotateKey, "clerk_synced": clerkPatchAttempted,
	})
}

// --- Create coupon (global; P5-ADMIN-010) ---

type createCouponRequest struct {
	ActionID       string `json:"action_id"`
	Reason         string `json:"reason"`
	Code           string `json:"code"`
	Description    string `json:"description"`
	Credits        int    `json:"credits"`
	ExpiresInDays  int    `json:"expires_in_days"`
	MaxRedemptions *int   `json:"max_redemptions"` // null = unlimited (still 1/org)
}

func isCouponCodeChar(rn rune) bool {
	return (rn >= 'A' && rn <= 'Z') || (rn >= 'a' && rn <= 'z') ||
		(rn >= '0' && rn <= '9') || rn == '-' || rn == '_'
}

// validateCouponCode bounds the coupon code shape. Shared by the create path
// (body field) and the set-active path (URL segment), so the revocation route
// can never be used to smuggle an unbounded or path-traversing segment into a
// query. Pure (unit-tested).
func validateCouponCode(code string) error {
	code = strings.TrimSpace(code)
	if n := len(code); n < 3 || n > 64 {
		return errors.New("code must be 3-64 characters")
	}
	for _, rn := range code {
		if !isCouponCodeChar(rn) {
			return errors.New("code may contain only letters, digits, '-' and '_'")
		}
	}
	return nil
}

// validateCouponInput checks the coupon fields. Pure (unit-tested).
func validateCouponInput(code string, credits, expiresInDays int, maxRedemptions *int) error {
	if err := validateCouponCode(code); err != nil {
		return err
	}
	if credits <= 0 || credits > 100000 {
		return errors.New("credits must be 1-100000")
	}
	if expiresInDays <= 0 || expiresInDays > 3650 {
		return errors.New("expires_in_days must be 1-3650")
	}
	if maxRedemptions != nil && *maxRedemptions <= 0 {
		return errors.New("max_redemptions must be positive or omitted")
	}
	return nil
}

// CreateCoupon creates a global promotional coupon. The coupon code is the
// PRIMARY KEY (natural dedup); the action_id idempotency claim happens first so
// a retry of the same action no-ops, while a different action reusing an
// existing code returns 409.
//
// POST /api/v1/admin/coupons  {action_id, reason, code, description, credits, expires_in_days, max_redemptions?}
func (h *AdminHandler) CreateCoupon(w http.ResponseWriter, r *http.Request) {
	var req createCouponRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAdminMutationBody)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}
	if err := validateMutationCommon(req.ActionID, req.Reason); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := validateCouponInput(req.Code, req.Credits, req.ExpiresInDays, req.MaxRedemptions); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	code := strings.TrimSpace(req.Code)
	actor := r.Header.Get("X-Admin-User-ID")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// Claim the action_id FIRST (idempotency) so a same-action retry no-ops
	// before we attempt the insert. Coupons are global → org_id is "".
	after := jsonState(map[string]any{
		"code": code, "credits": req.Credits, "expires_in_days": req.ExpiresInDays,
	})
	claimed, err := claimAdminAction(ctx, tx, req.ActionID, actor, "", "coupon.create", req.Reason, nil, after)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !claimed {
		writeJSON(w, http.StatusOK, map[string]any{"applied": false, "already_applied": true, "code": code})
		return
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO coupons (code, description, credits, expires_at, max_redemptions)
		VALUES ($1, $2, $3, NOW() + make_interval(days => $4), $5)`,
		code, req.Description, req.Credits, req.ExpiresInDays, req.MaxRedemptions)
	if err != nil {
		// A different action_id reusing an existing code → PK unique violation.
		// The deferred rollback also undoes the audit claim (no orphan row).
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "coupon code already exists"})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}
	h.log.Info("admin mutation applied", "action", "coupon.create", "code", code, "credits", req.Credits)
	writeJSON(w, http.StatusOK, map[string]any{"applied": true, "code": code, "credits": req.Credits})
}

// --- Disable / re-enable a coupon (P5-ADMIN-010) ---

type setCouponActiveRequest struct {
	ActionID string `json:"action_id"`
	Reason   string `json:"reason"`
	Active   bool   `json:"active"`
}

// SetCouponActive flips coupons.active — the revocation lever for a public
// promo code. The column and both read paths already existed (Redeem returns
// 410 coupon_inactive and Validate returns valid=false/coupon_inactive when
// active is false); this is the only writer, so before it existed a published
// code could be stopped only by waiting for its expiry or by an out-of-band
// database UPDATE with no audit trail.
//
// Already-granted credits are NOT clawed back: redemption is a one-way wallet
// top-up (no coupon-linked reversal exists), so disabling stops future
// redemptions only.
//
// The lookup is case-insensitive and returns the stored code. Codes are stored
// as supplied at creation while Redeem/Validate/AdminStats upper-case their
// input, so an exact-match-only revocation route would 404 on a coupon created
// in lower case — precisely when the lever is needed most.
//
// POST /api/v1/admin/coupons/{code}/set-active  {action_id, reason, active}
func (h *AdminHandler) SetCouponActive(w http.ResponseWriter, r *http.Request) {
	code := strings.TrimSpace(chi.URLParam(r, "code"))
	if err := validateCouponCode(code); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	var req setCouponActiveRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAdminMutationBody)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}
	if err := validateMutationCommon(req.ActionID, req.Reason); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	actor := r.Header.Get("X-Admin-User-ID")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// FOR UPDATE holds the same row lock Redeem takes, so a flip cannot
	// interleave with an in-flight redemption's active check.
	var (
		storedCode string
		curActive  bool
	)
	err = tx.QueryRow(ctx,
		`SELECT code, active FROM coupons WHERE UPPER(code) = UPPER($1) FOR UPDATE`,
		code,
	).Scan(&storedCode, &curActive)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "coupon not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Coupons are global → org_id is "", matching coupon.create.
	before := jsonState(map[string]any{"code": storedCode, "active": curActive})
	after := jsonState(map[string]any{"code": storedCode, "active": req.Active})
	claimed, err := claimAdminAction(ctx, tx, req.ActionID, actor, "", "coupon.set_active", req.Reason, before, after)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !claimed {
		writeJSON(w, http.StatusOK, map[string]any{
			"applied": false, "already_applied": true, "code": storedCode,
		})
		return
	}

	if _, err := tx.Exec(ctx,
		`UPDATE coupons SET active = $1 WHERE code = $2`,
		req.Active, storedCode,
	); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}

	h.log.Info("admin mutation applied", "action", "coupon.set_active",
		"code", storedCode, "active", req.Active, "changed", curActive != req.Active)
	writeJSON(w, http.StatusOK, map[string]any{
		"applied": true, "code": storedCode, "active": req.Active,
		"changed": curActive != req.Active,
	})
}

// --- Audit log read (P5-ADMIN-012) ---

type adminAuditRow struct {
	ID        string          `json:"id"`
	ActionID  string          `json:"action_id"`
	Actor     string          `json:"actor_user_id"`
	OrgID     string          `json:"org_id"`
	Action    string          `json:"action"`
	Reason    string          `json:"reason"`
	Before    json.RawMessage `json:"before_state"`
	After     json.RawMessage `json:"after_state"`
	CreatedAt time.Time       `json:"created_at"`
}

// AuditLog returns the admin mutation audit trail, optionally scoped to one org.
//
// GET /api/v1/admin/audit-log?org_id=&limit=
func (h *AdminHandler) AuditLog(w http.ResponseWriter, r *http.Request) {
	orgID := r.URL.Query().Get("org_id")
	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	const cols = `id, action_id, actor_user_id, org_id, action, reason, before_state, after_state, created_at`
	var (
		rows pgx.Rows
		err  error
	)
	if orgID != "" {
		rows, err = h.db.Query(ctx,
			`SELECT `+cols+` FROM admin_audit_log WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
			orgID, limit)
	} else {
		rows, err = h.db.Query(ctx,
			`SELECT `+cols+` FROM admin_audit_log ORDER BY created_at DESC LIMIT $1`,
			limit)
	}
	if err != nil {
		// Table may be absent on a fresh staging that hasn't run migration 032.
		h.log.Warn("admin: audit-log query (table missing?)", "error", err)
		writeJSON(w, http.StatusOK, []adminAuditRow{})
		return
	}
	defer rows.Close()

	out := []adminAuditRow{}
	for rows.Next() {
		var a adminAuditRow
		if err := rows.Scan(&a.ID, &a.ActionID, &a.Actor, &a.OrgID, &a.Action, &a.Reason, &a.Before, &a.After, &a.CreatedAt); err != nil {
			continue
		}
		out = append(out, a)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("admin: audit-log iteration", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	writeJSON(w, http.StatusOK, out)
}
