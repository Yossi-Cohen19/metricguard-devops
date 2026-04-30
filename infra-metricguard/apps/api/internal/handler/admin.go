package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// AdminHandler serves internal metrics for the super admin dashboard.
type AdminHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
}

// NewAdminHandler creates a new AdminHandler.
func NewAdminHandler(db *pgxpool.Pool, log *slog.Logger) *AdminHandler {
	return &AdminHandler{db: db, log: log}
}

// adminMetrics is the response shape for GET /api/v1/admin/metrics.
//
// Backwards compatible with the prior version: the original three fields
// (total_orgs, total_scans, top_orgs) are still present so the frontend
// works during a partial deploy.
type adminMetrics struct {
	// Legacy fields (kept for compat).
	TotalOrgs  int      `json:"total_orgs"`
	TotalScans int      `json:"total_scans"`
	TopOrgs    []topOrg `json:"top_orgs"`

	// Growth.
	NewOrgs7d  int `json:"new_orgs_7d"`
	NewOrgs30d int `json:"new_orgs_30d"`
	TotalUsers int `json:"total_users"` // from Clerk; -1 if Clerk not configured

	// Tier breakdown.
	TierEnterprise int `json:"tier_enterprise"`
	TierCredits    int `json:"tier_credits"`
	TierFreeLegacy int `json:"tier_free_legacy"` // legacy mg_free_* / mg_pro_*
	PastDue        int `json:"past_due"`

	// Revenue.
	MRRUSD                float64 `json:"mrr_usd"`
	ARRUSD                float64 `json:"arr_usd"`
	CreditRevenueAllTime  float64 `json:"credit_revenue_all_time_usd"`
	CreditRevenue30dUSD   float64 `json:"credit_revenue_30d_usd"`
	TotalCreditsPurchased int     `json:"total_credits_purchased"`

	// Scan engagement.
	Scans7d          int `json:"scans_7d"`
	Scans30d         int `json:"scans_30d"`
	ActiveOrgs30d    int `json:"active_orgs_30d"`
	TotalFindings    int `json:"total_findings"`
	OpenFindings    int `json:"open_findings"`
	CriticalOpen     int `json:"critical_open"`

	// Coupons.
	TotalCouponRedemptions  int             `json:"total_coupon_redemptions"`
	CreditsGrantedByCoupons int             `json:"credits_granted_by_coupons"`
	CouponBreakdown         []couponSummary `json:"coupon_breakdown"`

	// FinOps impact.
	TotalEstimatedWasteUSD float64 `json:"total_estimated_waste_usd"`
	TotalSavedUSD          float64 `json:"total_saved_usd"`
}

type topOrg struct {
	OrgID     string  `json:"org_id"`
	Tier      string  `json:"tier"`
	ScanCount int     `json:"scan_count"`
	TotalCost float64 `json:"total_cost"`
}

type couponSummary struct {
	Code            string    `json:"code"`
	CreditsPerUse   int       `json:"credits_per_use"`
	Redeemed        int       `json:"redeemed"`
	Active          bool      `json:"active"`
	ExpiresAt       time.Time `json:"expires_at"`
	Expired         bool      `json:"expired"`
	CreditsGranted  int       `json:"credits_granted"`
}

// MRRPerEnterpriseSeat is the headline MRR contribution of a single
// Enterprise subscription. Adjust if pricing changes.
const MRRPerEnterpriseSeat = 800.0

// Metrics returns aggregated platform metrics. Each query is independent and
// graceful: if one fails, we log and return zero/empty for that field rather
// than failing the whole response.
func (h *AdminHandler) Metrics(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	var m adminMetrics

	// --- Tier breakdown + total orgs (single query) ---
	rows, err := h.db.Query(ctx, `
		SELECT tier, legacy_key, COUNT(*)
		FROM licenses WHERE active = true
		GROUP BY tier, legacy_key
	`)
	if err == nil {
		for rows.Next() {
			var tier string
			var legacy bool
			var n int
			if err := rows.Scan(&tier, &legacy, &n); err != nil {
				continue
			}
			m.TotalOrgs += n
			switch {
			case legacy || tier == "free" || tier == "pro":
				m.TierFreeLegacy += n
			case tier == "credits" || tier == "basic":
				m.TierCredits += n
			case tier == "enterprise":
				m.TierEnterprise += n
			}
		}
		rows.Close()
	} else {
		h.log.Error("admin: tier breakdown", "error", err)
	}

	// --- Past-due licenses ---
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND payment_status = 'past_due'`,
	).Scan(&m.PastDue)

	// --- Growth: new orgs in 7d / 30d ---
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND created_at > NOW() - INTERVAL '7 days'`,
	).Scan(&m.NewOrgs7d)
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND created_at > NOW() - INTERVAL '30 days'`,
	).Scan(&m.NewOrgs30d)

	// --- Revenue ---
	m.MRRUSD = float64(m.TierEnterprise) * MRRPerEnterpriseSeat
	m.ARRUSD = m.MRRUSD * 12

	var amountAllCents, amount30dCents int64
	_ = h.db.QueryRow(ctx,
		`SELECT COALESCE(SUM(amount_cents), 0) FROM credit_purchases`,
	).Scan(&amountAllCents)
	_ = h.db.QueryRow(ctx,
		`SELECT COALESCE(SUM(amount_cents), 0) FROM credit_purchases WHERE created_at > NOW() - INTERVAL '30 days'`,
	).Scan(&amount30dCents)
	m.CreditRevenueAllTime = float64(amountAllCents) / 100.0
	m.CreditRevenue30dUSD = float64(amount30dCents) / 100.0

	_ = h.db.QueryRow(ctx,
		`SELECT COALESCE(SUM(credits), 0) FROM credit_purchases`,
	).Scan(&m.TotalCreditsPurchased)

	// --- Scan engagement ---
	_ = h.db.QueryRow(ctx, `SELECT COUNT(*) FROM sarif_reports`).Scan(&m.TotalScans)
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM sarif_reports WHERE created_at > NOW() - INTERVAL '7 days'`,
	).Scan(&m.Scans7d)
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM sarif_reports WHERE created_at > NOW() - INTERVAL '30 days'`,
	).Scan(&m.Scans30d)
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(DISTINCT org_id) FROM sarif_reports WHERE created_at > NOW() - INTERVAL '30 days'`,
	).Scan(&m.ActiveOrgs30d)

	// --- Findings ---
	_ = h.db.QueryRow(ctx, `SELECT COUNT(*) FROM findings`).Scan(&m.TotalFindings)
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM findings WHERE status = 'open'`,
	).Scan(&m.OpenFindings)
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM findings WHERE status = 'open' AND severity = 'critical'`,
	).Scan(&m.CriticalOpen)

	_ = h.db.QueryRow(ctx,
		`SELECT COALESCE(SUM(estimated_monthly_cost), 0) FROM findings WHERE status = 'open'`,
	).Scan(&m.TotalEstimatedWasteUSD)
	_ = h.db.QueryRow(ctx,
		`SELECT COALESCE(SUM(estimated_monthly_cost), 0) FROM findings WHERE status = 'resolved'`,
	).Scan(&m.TotalSavedUSD)

	// --- Coupons ---
	_ = h.db.QueryRow(ctx,
		`SELECT COUNT(*), COALESCE(SUM(credits_granted), 0) FROM coupon_redemptions`,
	).Scan(&m.TotalCouponRedemptions, &m.CreditsGrantedByCoupons)

	rows, err = h.db.Query(ctx, `
		SELECT
			c.code,
			c.credits,
			c.active,
			c.expires_at,
			COALESCE((SELECT COUNT(*) FROM coupon_redemptions r WHERE r.coupon_code = c.code), 0) AS redeemed
		FROM coupons c
		ORDER BY c.created_at DESC
	`)
	if err == nil {
		now := time.Now()
		for rows.Next() {
			var cs couponSummary
			if err := rows.Scan(&cs.Code, &cs.CreditsPerUse, &cs.Active, &cs.ExpiresAt, &cs.Redeemed); err != nil {
				continue
			}
			cs.Expired = now.After(cs.ExpiresAt)
			cs.CreditsGranted = cs.Redeemed * cs.CreditsPerUse
			m.CouponBreakdown = append(m.CouponBreakdown, cs)
		}
		rows.Close()
	} else {
		h.log.Error("admin: coupon breakdown", "error", err)
	}
	if m.CouponBreakdown == nil {
		m.CouponBreakdown = []couponSummary{}
	}

	// --- Top 5 most active orgs (legacy field, still useful) ---
	rows, err = h.db.Query(ctx, `
		SELECT
			l.org_id,
			l.tier,
			l.scan_count,
			COALESCE(SUM(f.estimated_monthly_cost) FILTER (WHERE f.status = 'open'), 0) AS total_cost
		FROM licenses l
		LEFT JOIN findings f ON f.org_id = l.org_id
		WHERE l.active = true
		GROUP BY l.org_id, l.tier, l.scan_count
		ORDER BY l.scan_count DESC, total_cost DESC
		LIMIT 5
	`)
	if err == nil {
		for rows.Next() {
			var org topOrg
			if err := rows.Scan(&org.OrgID, &org.Tier, &org.ScanCount, &org.TotalCost); err != nil {
				continue
			}
			m.TopOrgs = append(m.TopOrgs, org)
		}
		rows.Close()
	}
	if m.TopOrgs == nil {
		m.TopOrgs = []topOrg{}
	}

	// --- Clerk user count ---
	// Best-effort: missing key / network error → returns -1 so the UI can
	// distinguish "no data" from "zero users".
	m.TotalUsers = clerkTotalUsers(ctx, h.log)

	writeJSON(w, http.StatusOK, m)
}

// clerkTotalUsers asks Clerk for the total user count via /v1/users?limit=1.
// Clerk returns a paginated list; the response does not include a total in
// the body, so we read the `total_count` query-style hint via the dedicated
// /v1/users/count endpoint (available on every Clerk plan).
func clerkTotalUsers(ctx context.Context, log *slog.Logger) int {
	key := os.Getenv("CLERK_SECRET_KEY")
	if key == "" {
		return -1
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(cctx, http.MethodGet,
		"https://api.clerk.com/v1/users/count", nil)
	if err != nil {
		return -1
	}
	req.Header.Set("Authorization", "Bearer "+key)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Debug("clerk users/count failed (network)", "error", err)
		return -1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Debug("clerk users/count non-200", "status", resp.StatusCode)
		return -1
	}
	var body struct {
		TotalCount int `json:"total_count"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return -1
	}
	return body.TotalCount
}
