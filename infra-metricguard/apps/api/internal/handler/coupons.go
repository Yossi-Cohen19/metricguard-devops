package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// couponRedeemMaxBytes caps the POST /api/v1/coupons/redeem body. The
// payload is a single short code string; 4 KiB is far above any real
// coupon code and bounds the authenticated JSON endpoint. (G1)
const couponRedeemMaxBytes = 4 << 10

// CouponsHandler validates and redeems promotional coupons.
type CouponsHandler struct {
	db  DB
	log *slog.Logger
}

func NewCouponsHandler(db DB, log *slog.Logger) *CouponsHandler {
	return &CouponsHandler{db: db, log: log}
}

// Redeem applies a coupon to the authenticated org's wallet.
// POST /api/v1/coupons/redeem
// Body: {"code": "CELEBRATING_METRICGUARD_LAUNCH"}
//
// Status codes:
//
//	200 — credits granted (returns new balance)
//	404 — coupon code not found / inactive
//	410 — coupon expired
//	409 — this org already redeemed this coupon
//	423 — coupon hit its global max_redemptions cap
//	402 — caller has no active license (LicenseAuth would have caught this earlier)
func (h *CouponsHandler) Redeem(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, couponRedeemMaxBytes)
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large"})
		return
	}
	code := strings.TrimSpace(req.Code)
	// Normalise to upper-case for forgiving copy-paste; coupon codes are stored upper-case.
	code = strings.ToUpper(code)
	if code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "code is required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("coupon redeem: begin tx", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	var (
		credits        int
		expiresAt      time.Time
		active         bool
		maxRedemptions *int
	)
	// Audit batch rank=7 — FOR UPDATE serializes concurrent redemptions of
	// the same coupon code across orgs. Without it, N goroutines racing on
	// a coupon with max_redemptions = K can all observe `used < K` before
	// any INSERT lands, then all succeed — direct revenue loss whenever a
	// capped promo bursts. The row lock holds for the rest of this tx (the
	// COUNT + INSERT below), so all redemptions of the same coupon block
	// behind whoever holds the lock and re-read `used` consistently.
	err = tx.QueryRow(ctx,
		`SELECT credits, expires_at, active, max_redemptions
		 FROM coupons WHERE code = $1
		 FOR UPDATE`,
		code,
	).Scan(&credits, &expiresAt, &active, &maxRedemptions)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{
			"error":   "coupon_not_found",
			"message": "Unknown coupon code.",
		})
		return
	}
	if err != nil {
		h.log.Error("coupon redeem: lookup", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if !active {
		writeJSON(w, http.StatusGone, map[string]string{
			"error":   "coupon_inactive",
			"message": "This coupon is no longer active.",
		})
		return
	}
	if time.Now().After(expiresAt) {
		writeJSON(w, http.StatusGone, map[string]string{
			"error":   "coupon_expired",
			"message": "This coupon has expired.",
		})
		return
	}

	// Global cap check (per-org cap is enforced by the UNIQUE constraint
	// on the redemption insert).
	if maxRedemptions != nil {
		var used int
		if err := tx.QueryRow(ctx,
			`SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code = $1`,
			code,
		).Scan(&used); err != nil {
			h.log.Error("coupon redeem: count", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
		if used >= *maxRedemptions {
			writeJSON(w, http.StatusLocked, map[string]string{
				"error":   "coupon_limit_reached",
				"message": "This coupon has been fully redeemed.",
			})
			return
		}
	}

	// Insert redemption first — UNIQUE(coupon_code, org_id) makes this the
	// authoritative dedupe path. If it succeeds we know we are the first to
	// redeem; if it raises a unique-violation we know the org already has it.
	if _, err := tx.Exec(ctx,
		`INSERT INTO coupon_redemptions (coupon_code, org_id, credits_granted)
		 VALUES ($1, $2, $3)`,
		code, orgID, credits,
	); err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			writeJSON(w, http.StatusConflict, map[string]string{
				"error":   "already_redeemed",
				"message": "You've already used this coupon.",
			})
			return
		}
		h.log.Error("coupon redeem: insert redemption", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Top up the wallet.
	var newBalance int
	if err := tx.QueryRow(ctx,
		`UPDATE licenses
		 SET credits = credits + $1
		 WHERE org_id = $2 AND active = true
		 RETURNING credits`,
		credits, orgID,
	).Scan(&newBalance); err != nil {
		h.log.Error("coupon redeem: update wallet", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("coupon redeem: commit", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	h.log.Info("coupon redeemed",
		"org_id", orgID, "code", code,
		"credits_granted", credits, "new_balance", newBalance,
	)

	writeJSON(w, http.StatusOK, map[string]any{
		"code":            code,
		"credits_granted": credits,
		"balance":         newBalance,
		"message":         "Credits added to your wallet.",
	})
}

// Validate runs the same pre-flight checks as Redeem WITHOUT mutating any
// state. The CouponRedeemForm calls this on input to surface the coupon's
// metadata (credits, expires_at) AND any pre-flight rejection reason
// (already-redeemed / capped / inactive / expired / not-found) before the
// user clicks Redeem.
//
// POST /api/v1/coupons/validate.
// Body: {"code": "CELEBRATING_METRICGUARD_LAUNCH"}.
//
// Success: 200 {"valid": true, "credits": N, "expires_at": "…",
//                "redemptions_left": N | null}.
// Rejection: 200 {"valid": false, "reason": "<machine-readable>"}.
//
// 200 for the rejection path because the form needs to render the message
// the same way regardless of cause; only schema-shape problems return 4xx.
//
// Audit batch rank=4. Uses the master pool (not RLS) to match Redeem's
// cross-org COUNT(*) against coupon_redemptions.
func (h *CouponsHandler) Validate(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, couponRedeemMaxBytes)
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large"})
		return
	}
	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "code is required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var (
		credits        int
		expiresAt      time.Time
		active         bool
		maxRedemptions *int
	)
	err := h.db.QueryRow(ctx,
		`SELECT credits, expires_at, active, max_redemptions
		 FROM coupons WHERE code = $1`,
		code,
	).Scan(&credits, &expiresAt, &active, &maxRedemptions)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "reason": "coupon_not_found"})
		return
	}
	if err != nil {
		h.log.Error("coupon validate: lookup", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if !active {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "reason": "coupon_inactive"})
		return
	}
	if time.Now().After(expiresAt) {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "reason": "coupon_expired"})
		return
	}

	// Per-org already-redeemed check — matches Redeem's UNIQUE-violation path.
	var alreadyRedeemed bool
	if err := h.db.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM coupon_redemptions WHERE coupon_code = $1 AND org_id = $2)`,
		code, orgID,
	).Scan(&alreadyRedeemed); err != nil {
		h.log.Error("coupon validate: exists", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if alreadyRedeemed {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "reason": "already_redeemed"})
		return
	}

	// Global cap check — same shape as Redeem.
	var redemptionsLeft *int
	if maxRedemptions != nil {
		var used int
		if err := h.db.QueryRow(ctx,
			`SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code = $1`,
			code,
		).Scan(&used); err != nil {
			h.log.Error("coupon validate: count", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
			return
		}
		if used >= *maxRedemptions {
			writeJSON(w, http.StatusOK, map[string]any{"valid": false, "reason": "coupon_limit_reached"})
			return
		}
		left := *maxRedemptions - used
		redemptionsLeft = &left
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"valid":            true,
		"credits":          credits,
		"expires_at":       expiresAt.UTC().Format(time.RFC3339),
		"redemptions_left": redemptionsLeft,
	})
}

// AdminStats returns redemption stats for a coupon code. Behind AdminGuard.
// GET /api/v1/admin/coupons/{code}/stats
func (h *CouponsHandler) AdminStats(w http.ResponseWriter, r *http.Request) {
	code := strings.ToUpper(strings.TrimSpace(extractPathSuffix(r.URL.Path, "/admin/coupons/", "/stats")))
	if code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "code required in path"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var (
		credits        int
		expiresAt      time.Time
		active         bool
		maxRedemptions *int
		totalRedeemed  int
	)
	err := h.db.QueryRow(ctx, `
		SELECT c.credits, c.expires_at, c.active, c.max_redemptions,
		       COALESCE((SELECT COUNT(*) FROM coupon_redemptions WHERE coupon_code = c.code), 0)
		FROM coupons c WHERE c.code = $1
	`, code).Scan(&credits, &expiresAt, &active, &maxRedemptions, &totalRedeemed)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "coupon not found"})
		return
	}
	if err != nil {
		h.log.Error("coupon admin stats", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	out := map[string]any{
		"code":            code,
		"credits_per_use": credits,
		"expires_at":      expiresAt,
		"expired":         time.Now().After(expiresAt),
		"active":          active,
		"total_redeemed":  totalRedeemed,
		"max_redemptions": maxRedemptions, // null → unlimited
		"credits_granted": totalRedeemed * credits,
	}
	writeJSON(w, http.StatusOK, out)
}

// extractPathSuffix returns the segment between two anchors in a URL path.
// e.g. ("/api/v1/admin/coupons/FOO/stats", "/admin/coupons/", "/stats") → "FOO".
func extractPathSuffix(path, prefix, suffix string) string {
	i := strings.Index(path, prefix)
	if i < 0 {
		return ""
	}
	rest := path[i+len(prefix):]
	if suffix != "" {
		j := strings.LastIndex(rest, suffix)
		if j >= 0 {
			rest = rest[:j]
		}
	}
	return rest
}
