package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
)

type adminClerkClient interface {
	GetOrgMetadata(orgID string) (integration.OrgMetadata, error)
	UpdateOrgOnUpgrade(orgID, tier, stripeCustomerID, licenseKey string) error
	UpdateOrgLicenseKey(orgID, licenseKey string) error
}

// AdminHandler serves internal metrics for the super admin dashboard.
type AdminHandler struct {
	db     *pgxpool.Pool
	log    *slog.Logger
	clerk  adminClerkClient
	signer *license.Signer
	cr     *crypto.Crypto
}

// NewAdminHandler creates a new AdminHandler.
func NewAdminHandler(db *pgxpool.Pool, log *slog.Logger) *AdminHandler {
	return &AdminHandler{db: db, log: log}
}

// NewAdminHandlerWithLicenseSync creates an AdminHandler that can keep manual
// tier grants aligned across DB credentials and Clerk private metadata.
func NewAdminHandlerWithLicenseSync(
	db *pgxpool.Pool,
	log *slog.Logger,
	clerk *integration.ClerkClient,
	signer *license.Signer,
	cr *crypto.Crypto,
) *AdminHandler {
	h := NewAdminHandler(db, log)
	h.clerk = clerk
	h.signer = signer
	h.cr = cr
	return h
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
	TierFreeLegacy int `json:"tier_free_legacy"` // legacy mg_free_* / retired free rows
	PastDue        int `json:"past_due"`

	// Revenue.
	MRRUSD float64 `json:"mrr_usd"`
	ARRUSD float64 `json:"arr_usd"`
	// MRRSource is "stripe" when mrr_usd/arr_usd reflect real summed Stripe
	// subscription revenue, or "estimated" when Stripe was unset/unreachable
	// and the figures fall back to enterprise_count × list price.
	MRRSource             string  `json:"mrr_source"`
	CreditRevenueAllTime  float64 `json:"credit_revenue_all_time_usd"`
	CreditRevenue30dUSD   float64 `json:"credit_revenue_30d_usd"`
	TotalCreditsPurchased int     `json:"total_credits_purchased"`

	// Scan engagement.
	Scans7d          int `json:"scans_7d"`
	Scans30d         int `json:"scans_30d"`
	ActiveOrgs30d    int `json:"active_orgs_30d"`
	TotalFindings    int `json:"total_findings"`
	OpenFindings     int `json:"open_findings"`
	ResolvedFindings int `json:"resolved_findings"`
	CriticalOpen     int `json:"critical_open"`

	// Coupons.
	TotalCouponRedemptions  int             `json:"total_coupon_redemptions"`
	CreditsGrantedByCoupons int             `json:"credits_granted_by_coupons"`
	CouponBreakdown         []couponSummary `json:"coupon_breakdown"`

	// FinOps impact.
	TotalEstimatedWasteUSD    float64 `json:"total_estimated_waste_usd"`
	OpenCostWithheldCount     int     `json:"open_cost_withheld_count"`
	OpenCostUnknownCount      int     `json:"open_cost_unknown_count"`
	TotalSavedUSD             float64 `json:"total_saved_usd"`
	ResolvedCostWithheldCount int     `json:"resolved_cost_withheld_count"`
	ResolvedCostUnknownCount  int     `json:"resolved_cost_unknown_count"`
}

type topOrg struct {
	OrgID                 string  `json:"org_id"`
	Tier                  string  `json:"tier"`
	ScanCount             int     `json:"scan_count"`
	TotalCost             float64 `json:"total_cost"`
	OpenFindings          int     `json:"open_findings"`
	OpenCostWithheldCount int     `json:"open_cost_withheld_count"`
	OpenCostUnknownCount  int     `json:"open_cost_unknown_count"`
}

type couponSummary struct {
	Code           string    `json:"code"`
	CreditsPerUse  int       `json:"credits_per_use"`
	Redeemed       int       `json:"redeemed"`
	Active         bool      `json:"active"`
	ExpiresAt      time.Time `json:"expires_at"`
	Expired        bool      `json:"expired"`
	CreditsGranted int       `json:"credits_granted"`
}

// MRRPerEnterpriseSeat is the headline MRR contribution of a single
// Enterprise subscription. Adjust if pricing changes.
const MRRPerEnterpriseSeat = 750.0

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
			case tier == "enterprise" || tier == "pro":
				m.TierEnterprise += n
			case tier == "credits" || tier == "basic":
				m.TierCredits += n
			case legacy || tier == "free":
				m.TierFreeLegacy += n
			}
		}
		rows.Close()
	} else {
		h.log.Error("admin: tier breakdown", "error", err)
	}

	// rank=71: replace 14 swallowed _ = QueryRow().Scan() calls with the
	// existing clerkTotalUsers -1 sentinel pattern. Pre-rank=71 a transient
	// DB blip during admin.Metrics would silently leave each field at 0,
	// and the admin dashboard would render "$0 MRR" / "0 critical open"
	// indistinguishable from genuine zero. Warn + sentinel keeps a debug
	// trail and lets the dashboard render "—" for the unreachable fields.
	scanOrSentinel := func(label string, dst any, sql string, args ...any) {
		if err := h.db.QueryRow(ctx, sql, args...).Scan(dst); err != nil {
			h.log.Warn("admin metrics: scalar query failed", "label", label, "error", err)
			switch v := dst.(type) {
			case *int:
				*v = -1
			case *int64:
				*v = -1
			case *float64:
				*v = -1
			}
		}
	}

	// --- Past-due licenses ---
	scanOrSentinel("past_due", &m.PastDue,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND payment_status = 'past_due'`)

	// --- Growth: new orgs in 7d / 30d ---
	scanOrSentinel("new_orgs_7d", &m.NewOrgs7d,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND created_at > NOW() - INTERVAL '7 days'`)
	scanOrSentinel("new_orgs_30d", &m.NewOrgs30d,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND created_at > NOW() - INTERVAL '30 days'`)

	// --- Revenue ---
	// Real MRR is the sum of active Stripe subscription amounts (the same
	// read-only list the StripeDrift card already calls). Fall back to the
	// enterprise_count × $750 estimate when Stripe is unset/unreachable so the
	// dashboard always renders a number; mrr_source tells the UI which it is.
	m.MRRUSD = float64(m.TierEnterprise) * MRRPerEnterpriseSeat
	m.MRRSource = "estimated"
	if realMRR, ok := stripeActiveMRR(ctx, h.log); ok {
		m.MRRUSD = realMRR
		m.MRRSource = "stripe"
	}
	m.ARRUSD = m.MRRUSD * 12

	var amountAllCents, amount30dCents int64
	scanOrSentinel("credit_revenue_all_cents", &amountAllCents,
		`SELECT COALESCE(SUM(amount_cents), 0) FROM credit_purchases`)
	scanOrSentinel("credit_revenue_30d_cents", &amount30dCents,
		`SELECT COALESCE(SUM(amount_cents), 0) FROM credit_purchases WHERE created_at > NOW() - INTERVAL '30 days'`)
	if amountAllCents >= 0 {
		m.CreditRevenueAllTime = float64(amountAllCents) / 100.0
	} else {
		m.CreditRevenueAllTime = -1
	}
	if amount30dCents >= 0 {
		m.CreditRevenue30dUSD = float64(amount30dCents) / 100.0
	} else {
		m.CreditRevenue30dUSD = -1
	}

	scanOrSentinel("total_credits_purchased", &m.TotalCreditsPurchased,
		`SELECT COALESCE(SUM(credits), 0) FROM credit_purchases`)

	// --- Scan engagement ---
	scanOrSentinel("total_scans", &m.TotalScans, `SELECT COUNT(*) FROM sarif_reports`)
	scanOrSentinel("scans_7d", &m.Scans7d,
		`SELECT COUNT(*) FROM sarif_reports WHERE created_at > NOW() - INTERVAL '7 days'`)
	scanOrSentinel("scans_30d", &m.Scans30d,
		`SELECT COUNT(*) FROM sarif_reports WHERE created_at > NOW() - INTERVAL '30 days'`)
	scanOrSentinel("active_orgs_30d", &m.ActiveOrgs30d,
		`SELECT COUNT(DISTINCT org_id) FROM sarif_reports WHERE created_at > NOW() - INTERVAL '30 days'`)

	// --- Findings ---
	scanOrSentinel("total_findings", &m.TotalFindings, `SELECT COUNT(*) FROM findings`)
	scanOrSentinel("critical_open", &m.CriticalOpen,
		`SELECT COUNT(*) FROM findings WHERE status = 'open' AND severity = 'critical'`)

	// Keep each monetary subtotal, its exact status population, and its
	// withheld/unknown coverage counts in one aggregate query. The cost flag
	// stays inside FILTER so unavailable rows remain counted in the population.
	if err := h.db.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status = 'open') AS open_findings,
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'open' AND cost_withheld IS FALSE), 0)
				AS total_estimated_waste_usd,
			COUNT(*) FILTER (WHERE status = 'open' AND cost_withheld IS TRUE)
				AS open_cost_withheld_count,
			COUNT(*) FILTER (WHERE status = 'open' AND cost_withheld IS NULL)
				AS open_cost_unknown_count,
			COUNT(*) FILTER (WHERE status = 'resolved') AS resolved_findings,
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'resolved' AND cost_withheld IS FALSE), 0)
				AS total_saved_usd,
			COUNT(*) FILTER (WHERE status = 'resolved' AND cost_withheld IS TRUE)
				AS resolved_cost_withheld_count,
			COUNT(*) FILTER (WHERE status = 'resolved' AND cost_withheld IS NULL)
				AS resolved_cost_unknown_count
		FROM findings
	`).Scan(
		&m.OpenFindings,
		&m.TotalEstimatedWasteUSD,
		&m.OpenCostWithheldCount,
		&m.OpenCostUnknownCount,
		&m.ResolvedFindings,
		&m.TotalSavedUSD,
		&m.ResolvedCostWithheldCount,
		&m.ResolvedCostUnknownCount,
	); err != nil {
		h.log.Warn("admin metrics: scalar query failed", "label", "finding_cost_coverage", "error", err)
		m.OpenFindings = -1
		m.TotalEstimatedWasteUSD = -1
		m.OpenCostWithheldCount = -1
		m.OpenCostUnknownCount = -1
		m.ResolvedFindings = -1
		m.TotalSavedUSD = -1
		m.ResolvedCostWithheldCount = -1
		m.ResolvedCostUnknownCount = -1
	}

	// --- Coupons ---
	if err := h.db.QueryRow(ctx,
		`SELECT COUNT(*), COALESCE(SUM(credits_granted), 0) FROM coupon_redemptions`,
	).Scan(&m.TotalCouponRedemptions, &m.CreditsGrantedByCoupons); err != nil {
		h.log.Warn("admin metrics: scalar query failed", "label", "coupon_redemptions", "error", err)
		m.TotalCouponRedemptions = -1
		m.CreditsGrantedByCoupons = -1
	}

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
			COALESCE(SUM(f.estimated_monthly_cost)
				FILTER (WHERE f.status = 'open' AND f.cost_withheld IS FALSE), 0) AS total_cost,
			COUNT(f.id) FILTER (WHERE f.status = 'open') AS open_findings,
			COUNT(f.id) FILTER (WHERE f.status = 'open' AND f.cost_withheld IS TRUE)
				AS open_cost_withheld_count,
			COUNT(f.id) FILTER (WHERE f.status = 'open' AND f.cost_withheld IS NULL)
				AS open_cost_unknown_count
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
			if err := rows.Scan(&org.OrgID, &org.Tier, &org.ScanCount, &org.TotalCost,
				&org.OpenFindings, &org.OpenCostWithheldCount, &org.OpenCostUnknownCount); err != nil {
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

// RecentOrgs returns the N most-recently provisioned orgs for the founder
// dashboard's "Latest signups" feed.
//
// GET /api/v1/admin/recent-orgs?limit=10
func (h *AdminHandler) RecentOrgs(w http.ResponseWriter, r *http.Request) {
	limit := 10
	if v := r.URL.Query().Get("limit"); v != "" {
		// gentle clamp
		var n int
		if _, err := json.Number(v).Int64(); err == nil {
			_, _ = json.Number(v).Float64()
		}
		if parsed, err := json.Number(v).Int64(); err == nil {
			n = int(parsed)
		}
		if n > 0 && n <= 50 {
			limit = n
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT org_id, COALESCE(NULLIF(org_name, ''), '(unnamed)'), tier, credits, created_at
		FROM licenses WHERE active = true
		ORDER BY created_at DESC
		LIMIT $1
	`, limit)
	if err != nil {
		h.log.Error("admin: recent orgs", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer rows.Close()

	type recentOrg struct {
		OrgID     string    `json:"org_id"`
		OrgName   string    `json:"org_name"`
		Tier      string    `json:"tier"`
		Credits   int       `json:"credits"`
		CreatedAt time.Time `json:"created_at"`
	}
	var out []recentOrg
	for rows.Next() {
		var o recentOrg
		if err := rows.Scan(&o.OrgID, &o.OrgName, &o.Tier, &o.Credits, &o.CreatedAt); err != nil {
			continue
		}
		out = append(out, o)
	}
	if out == nil {
		out = []recentOrg{}
	}
	writeJSON(w, http.StatusOK, out)
}

// RecentScanErrors returns the latest scan-pipeline failures.
// GET /api/v1/admin/scan-errors?limit=20
func (h *AdminHandler) RecentScanErrors(w http.ResponseWriter, r *http.Request) {
	limit := 20
	if v := r.URL.Query().Get("limit"); v != "" {
		if parsed, err := json.Number(v).Int64(); err == nil {
			n := int(parsed)
			if n > 0 && n <= 100 {
				limit = n
			}
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT id, org_id, repository, error_type, error_message, created_at
		FROM scan_errors
		ORDER BY created_at DESC
		LIMIT $1
	`, limit)
	if err != nil {
		// Table may not exist on a fresh staging that hasn't run migration 010.
		// Return empty list so the dashboard still renders.
		h.log.Warn("admin: scan_errors query (table missing?)", "error", err)
		writeJSON(w, http.StatusOK, []any{})
		return
	}
	defer rows.Close()

	type scanErr struct {
		ID         string    `json:"id"`
		OrgID      string    `json:"org_id"`
		Repository string    `json:"repository"`
		ErrorType  string    `json:"error_type"`
		Message    string    `json:"error_message"`
		CreatedAt  time.Time `json:"created_at"`
	}
	var out []scanErr
	for rows.Next() {
		var e scanErr
		if err := rows.Scan(&e.ID, &e.OrgID, &e.Repository, &e.ErrorType, &e.Message, &e.CreatedAt); err != nil {
			continue
		}
		out = append(out, e)
	}
	if out == nil {
		out = []scanErr{}
	}
	writeJSON(w, http.StatusOK, out)
}

// StripeDrift compares Stripe's notion of active subscriptions vs the DB's.
// A non-zero drift means a webhook missed delivery or the DB row for an
// active customer is wrong. Useful early-warning while we're small and one
// drifted row is a real percentage.
//
// GET /api/v1/admin/stripe-drift
func (h *AdminHandler) StripeDrift(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var dbActive int
	if err := h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM licenses WHERE active = true AND tier = 'enterprise'`,
	).Scan(&dbActive); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	stripeActive, ok := stripeActiveSubscriptionCount(ctx, h.log)

	out := map[string]any{
		"db_active_enterprise":        dbActive,
		"stripe_active_subscriptions": stripeActive, // -1 when Stripe unreachable
		"stripe_reachable":            ok,
	}
	if ok {
		out["drift"] = stripeActive - dbActive
		out["in_sync"] = stripeActive == dbActive
	}
	writeJSON(w, http.StatusOK, out)
}

// OrgDetail returns the full picture for one org: license, recent scans,
// findings counts, credit purchases, coupon redemptions.
//
// GET /api/v1/admin/orgs/{org_id}
func (h *AdminHandler) OrgDetail(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "org_id")
	if orgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var lic struct {
		OrgID            string     `json:"org_id"`
		OrgName          string     `json:"org_name"`
		Tier             string     `json:"tier"`
		Key              string     `json:"key_masked"`
		Credits          int        `json:"credits"`
		Reserved         int        `json:"reserved_credits"`
		Active           bool       `json:"active"`
		LegacyKey        bool       `json:"legacy_key"`
		PaymentStatus    string     `json:"payment_status"`
		ScanCount        int        `json:"scan_count"`
		ExpiresAt        time.Time  `json:"expires_at"`
		CreatedAt        time.Time  `json:"created_at"`
		JWTExpires       *time.Time `json:"jwt_expires_at,omitempty"`
		StripeCustomerID string     `json:"stripe_customer_id"`
	}
	// B-1: the raw license key is no longer stored in plaintext (only its
	// SHA-256 hash), so the admin detail view cannot render a masked key from
	// the DB. The full key lives in Clerk private_metadata; admin shows only a
	// non-secret placeholder.
	err := h.db.QueryRow(ctx, `
		SELECT org_id, COALESCE(NULLIF(org_name, ''), '(unnamed)'), tier,
		       credits, reserved_credits, active, legacy_key, payment_status,
		       scan_count, expires_at, created_at, jwt_expires_at,
		       COALESCE(stripe_customer_id, '')
		FROM licenses WHERE org_id = $1
	`, orgID).Scan(
		&lic.OrgID, &lic.OrgName, &lic.Tier,
		&lic.Credits, &lic.Reserved, &lic.Active, &lic.LegacyKey, &lic.PaymentStatus,
		&lic.ScanCount, &lic.ExpiresAt, &lic.CreatedAt, &lic.JWTExpires,
		&lic.StripeCustomerID,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "org not found"})
		return
	}
	if err != nil {
		h.log.Error("admin: org detail license", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	lic.Key = "•••• (stored hashed — full key in Clerk)"

	// Recent scans (last 20) with a finding count per report (P5-ADMIN-008).
	type scanRow struct {
		ID           string    `json:"id"`
		Repository   string    `json:"repository"`
		Branch       string    `json:"branch"`
		CommitSHA    string    `json:"commit_sha"`
		CreatedAt    time.Time `json:"created_at"`
		FindingCount int       `json:"finding_count"`
	}
	var scans []scanRow
	if rows, qerr := h.db.Query(ctx, `
		SELECT s.id, s.repository, COALESCE(s.branch, ''), COALESCE(s.commit_sha, ''),
		       s.created_at, COUNT(f.id)
		FROM sarif_reports s
		LEFT JOIN findings f ON f.report_id = s.id
		WHERE s.org_id = $1
		GROUP BY s.id, s.repository, s.branch, s.commit_sha, s.created_at
		ORDER BY s.created_at DESC LIMIT 20
	`, orgID); qerr == nil {
		for rows.Next() {
			var s scanRow
			if err := rows.Scan(&s.ID, &s.Repository, &s.Branch, &s.CommitSHA, &s.CreatedAt, &s.FindingCount); err == nil {
				scans = append(scans, s)
			}
		}
		rows.Close()
	}

	// Findings by severity
	findingsBySeverity := map[string]int{}
	if rows, qerr := h.db.Query(ctx, `
		SELECT severity, COUNT(*) FROM findings WHERE org_id = $1 GROUP BY severity
	`, orgID); qerr == nil {
		for rows.Next() {
			var sev string
			var n int
			if err := rows.Scan(&sev, &n); err == nil {
				findingsBySeverity[sev] = n
			}
		}
		rows.Close()
	}

	// Credit purchases. `verified=false` flags an amount-drift / mis-billing the
	// webhook recorded without crediting the wallet (P5-ADMIN-006 double-meter
	// detection) — surfaced here for manual reconciliation.
	type purchase struct {
		Credits       int       `json:"credits"`
		AmountUSD     float64   `json:"amount_usd"`
		StripeSession string    `json:"stripe_checkout_session"`
		Verified      bool      `json:"verified"`
		CreatedAt     time.Time `json:"created_at"`
	}
	var purchases []purchase
	if rows, qerr := h.db.Query(ctx, `
		SELECT credits, amount_cents, COALESCE(stripe_checkout_session, ''),
		       COALESCE(verified, true), created_at
		FROM credit_purchases WHERE org_id = $1
		ORDER BY created_at DESC
	`, orgID); qerr == nil {
		for rows.Next() {
			var p purchase
			var cents int
			if err := rows.Scan(&p.Credits, &cents, &p.StripeSession, &p.Verified, &p.CreatedAt); err == nil {
				p.AmountUSD = float64(cents) / 100.0
				purchases = append(purchases, p)
			}
		}
		rows.Close()
	}

	// Coupon redemptions
	type redemption struct {
		Code       string    `json:"code"`
		Credits    int       `json:"credits"`
		RedeemedAt time.Time `json:"redeemed_at"`
	}
	var redemptions []redemption
	if rows, qerr := h.db.Query(ctx, `
		SELECT coupon_code, credits_granted, redeemed_at
		FROM coupon_redemptions WHERE org_id = $1
		ORDER BY redeemed_at DESC
	`, orgID); qerr == nil {
		for rows.Next() {
			var rd redemption
			if err := rows.Scan(&rd.Code, &rd.Credits, &rd.RedeemedAt); err == nil {
				redemptions = append(redemptions, rd)
			}
		}
		rows.Close()
	}

	// Credits used = completed Reserve→Complete cycles (one credit each). The
	// current balance + reserved holds + purchases are already shown; this adds
	// lifetime consumption. -1 sentinel keeps "unknown" distinct from genuine 0.
	creditsUsed := 0
	if err := h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM scan_reservations WHERE org_id = $1 AND status = 'completed'`,
		orgID,
	).Scan(&creditsUsed); err != nil {
		h.log.Warn("admin: org credits_used query", "error", err, "org_id", orgID)
		creditsUsed = -1
	}

	// Reservation ledger: breakdown by status + a stuck-pending count
	// (pending past its expiry, i.e. awaiting the next sweep) (P5-ADMIN-006).
	reservations := map[string]int{"pending": 0, "completed": 0, "expired": 0, "stuck_pending": 0}
	if rows, qerr := h.db.Query(ctx,
		`SELECT status, COUNT(*) FROM scan_reservations WHERE org_id = $1 GROUP BY status`,
		orgID); qerr == nil {
		for rows.Next() {
			var st string
			var n int
			if err := rows.Scan(&st, &n); err == nil {
				reservations[st] = n
			}
		}
		rows.Close()
	}
	var stuckPending int
	if err := h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM scan_reservations WHERE org_id = $1 AND status = 'pending' AND expires_at < NOW()`,
		orgID).Scan(&stuckPending); err == nil {
		reservations["stuck_pending"] = stuckPending
	}

	// Per-org integration / LCFL providers: provider + enabled + last_alert_at
	// (no config decrypt on the admin path — masked-value preview is a follow-up).
	type integ struct {
		Provider    string     `json:"provider"`
		IsLcfl      bool       `json:"is_lcfl"`
		Enabled     bool       `json:"enabled"`
		LastAlertAt *time.Time `json:"last_alert_at"`
	}
	integrations := []integ{}
	if rows, qerr := h.db.Query(ctx,
		`SELECT provider, enabled, last_alert_at FROM integration_configs WHERE org_id = $1 ORDER BY provider`,
		orgID); qerr == nil {
		for rows.Next() {
			var it integ
			if err := rows.Scan(&it.Provider, &it.Enabled, &it.LastAlertAt); err == nil {
				it.IsLcfl = IsLcflProvider(it.Provider)
				integrations = append(integrations, it)
			}
		}
		rows.Close()
	}

	// Live Stripe subscription state for the payer panel. Read-only; nil when
	// the org has no stripe_customer_id (credits/legacy) or Stripe is
	// unset/unreachable — the UI renders "no Stripe customer on file".
	var subscription *orgSubscription
	if sub, ok := stripeSubscriptionForCustomer(ctx, h.log, lic.StripeCustomerID); ok {
		subscription = sub
	}

	if scans == nil {
		scans = []scanRow{}
	}
	if purchases == nil {
		purchases = []purchase{}
	}
	if redemptions == nil {
		redemptions = []redemption{}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"license":              lic,
		"recent_scans":         scans,
		"findings_by_severity": findingsBySeverity,
		"credit_purchases":     purchases,
		"coupon_redemptions":   redemptions,
		"credits_used":         creditsUsed,
		"stripe_subscription":  subscription, // null when none on file
		"reservations":         reservations,
		"integrations":         integrations,
	})
}

// adminRawReportMaxBytes caps the raw SARIF blob the admin endpoint
// will return in a single response. Aligned with the SARIF upload
// cap (G1-01: 50 MB for Enterprise); a report larger than this is
// truncated rather than streamed wholesale to bound API memory.
const adminRawReportMaxBytes = 50 << 20

// RawReport streams the original SARIF JSON for a stored report. Useful for
// debugging customer issues without asking them to re-run the scan.
//
// GET /api/v1/admin/reports/{report_id}/raw
//
// G1-05 + P6-SEC-014 (D-18): access is recorded on THREE channels.
// (1) the AuditLog middleware allow-list match (audit.go), which
// fires at response time so a mid-stream error still produces
// evidence the access was attempted; (2) a per-access h.log.Info
// line recording the org_id / repository being viewed, so the
// evidence shows which customer's data was touched and not just
// which report id; and (3) — added by D-18 — a durable
// `admin.raw_report.read` row in admin_audit_log, because the first
// two are structured-log-only and live log forwarding is documented
// absent in OPERATIONS_MANUAL. The SQL row is the one a SOC-2
// reviewer can actually query. The blob is capped at 50 MB (the
// Enterprise SARIF upload limit); larger reports return a 413 with a
// pointer to the org-scoped /sarif/upload re-upload path.
func (h *AdminHandler) RawReport(w http.ResponseWriter, r *http.Request) {
	reportID := chi.URLParam(r, "report_id")
	if reportID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "report_id required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	// Pre-flight metadata: org_id + repo + byte length. Logged BEFORE
	// the bytes leave the DB so the audit trail records the attempt
	// even if the subsequent stream errors out mid-transfer.
	var rawLen int
	var orgID, repo string
	err := h.db.QueryRow(ctx,
		`SELECT pg_column_size(raw_report), org_id, repository FROM sarif_reports WHERE id = $1`,
		reportID,
	).Scan(&rawLen, &orgID, &repo)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "report not found"})
		return
	}
	if err != nil {
		h.log.Error("admin: raw SARIF metadata lookup", "error", err, "report_id", reportID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Per-access SOC-2 audit line. Even if `w.Write(raw)` below
	// errors out, this line is in the log before any bytes are sent.
	h.log.Info("admin: raw SARIF access",
		"report_id", reportID, "org_id", orgID, "repository", repo,
		"actor", r.Header.Get("X-Admin-User-ID"),
		"bytes", rawLen,
	)

	overCap := rawLen > adminRawReportMaxBytes

	// P6-SEC-014 gap 2 — durable audit row for the read, not just the
	// structured log line. The Phase 6 audit recorded raw-report access as
	// "structured-log-only", and OPERATIONS_MANUAL documents live log
	// forwarding as absent — so today the structured line is the only record
	// and it is not queryable, not retained, and not what a SOC-2 reviewer is
	// shown. This row puts founder access to a customer's raw SARIF in the
	// same table as every other sensitive action.
	//
	// Written BEFORE any bytes leave the handler and BEFORE the size-cap
	// branch, so both the served read and the 413-refused read (which still
	// disclosed org / repository / size to the caller) leave evidence. A
	// failed insert fails the request with 500 and streams nothing:
	// unauditable access to customer scan data is refused, not silently
	// served. The 404 path deliberately writes no row — nothing was
	// disclosed and there is no org to attribute it to.
	if err := h.recordRawReportAccess(ctx, reportID, orgID, repo, rawLen, overCap, r); err != nil {
		h.log.Error("admin: raw SARIF audit insert failed",
			"error", err, "report_id", reportID, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "audit write failed"})
		return
	}

	if overCap {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{
			"error":     "raw report exceeds admin-stream cap (50MB)",
			"bytes":     rawLen,
			"max_bytes": adminRawReportMaxBytes,
			"hint":      "fetch via /admin/orgs/{org_id} and the per-finding views instead",
		})
		return
	}

	var raw []byte
	if err := h.db.QueryRow(ctx,
		`SELECT raw_report FROM sarif_reports WHERE id = $1`,
		reportID,
	).Scan(&raw); err != nil {
		h.log.Error("admin: raw SARIF body fetch", "error", err, "report_id", reportID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition",
		"inline; filename=\""+strings.ReplaceAll(repo, "/", "_")+"-"+reportID[:8]+".sarif.json\"")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

// adminRawReportReadAction is the admin_audit_log action for a founder read
// of a customer's stored raw SARIF blob.
const adminRawReportReadAction = "admin.raw_report.read"

// recordRawReportAccess writes the P6-SEC-014 audit row for a raw-report
// read. Read-only access, so before_state is NULL — there is no prior state
// to restore, only an access to attribute.
//
// REDACTION CONTRACT: the row carries the report id, the owning org, the
// repository name, and the blob size — the metadata that answers "whose scan
// data did the founder look at, and when". It carries NO SARIF content, no
// license key, and no JWT. `repository` is customer metadata already recorded
// on the adjacent structured line (and rendered in the admin console); the
// 50 MB SARIF body is never copied here.
//
// actor_user_id is the AdminGuard-verified X-Admin-User-ID (the route is
// mounted behind middleware.AdminGuard, so this header has already been
// constant-time compared against ADMIN_USER_ID). It is bounded anyway so a
// future re-mount cannot turn it into an unbounded write.
func (h *AdminHandler) recordRawReportAccess(
	ctx context.Context,
	reportID, orgID, repo string,
	rawLen int,
	overCap bool,
	r *http.Request,
) error {
	actor := strings.TrimSpace(r.Header.Get("X-Admin-User-ID"))
	if actor == "" {
		actor = "admin"
	}
	if len(actor) > 200 {
		actor = actor[:200]
	}
	after := jsonState(map[string]any{
		"report_id":  reportID,
		"repository": repo,
		"bytes":      rawLen,
		// false when the blob exceeded adminRawReportMaxBytes and the caller
		// got a 413 — the access was attempted and metadata disclosed, but no
		// SARIF bytes were served.
		"served": !overCap,
	})
	_, err := h.db.Exec(ctx,
		`INSERT INTO admin_audit_log
			(action_id, actor_user_id, org_id, action, reason, before_state, after_state)
		 VALUES (gen_random_uuid()::text, $1, $2, $3, $4, NULL, $5)`,
		actor, orgID, adminRawReportReadAction,
		"founder read of stored raw SARIF report", after,
	)
	return err
}

// stripeActiveSubscriptionCount counts active subscriptions in Stripe via the
// REST list endpoint. Returns (count, true) on success or (-1, false) on any
// failure. Does NOT use stripe-go to avoid coupling the admin handler to the
// SDK; the call is read-only and the response shape is stable.
func stripeActiveSubscriptionCount(ctx context.Context, log *slog.Logger) (int, bool) {
	key := os.Getenv("STRIPE_SECRET_KEY")
	if key == "" {
		return -1, false
	}

	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	count := 0
	startingAfter := ""
	for page := 0; page < 10; page++ {
		reqURL := stripeAPIBase + "/v1/subscriptions?limit=100&status=active"
		if startingAfter != "" {
			reqURL += "&starting_after=" + startingAfter
		}
		req, err := http.NewRequestWithContext(cctx, http.MethodGet, reqURL, nil)
		if err != nil {
			return -1, false
		}
		req.Header.Set("Authorization", "Bearer "+key)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			log.Debug("stripe drift: request failed", "error", err)
			return -1, false
		}
		if !stripeOK(resp) {
			resp.Body.Close()
			log.Debug("stripe drift: non-2xx", "status", resp.StatusCode)
			return -1, false
		}
		var body struct {
			HasMore bool `json:"has_more"`
			Data    []struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		dec := json.NewDecoder(resp.Body)
		if err := dec.Decode(&body); err != nil {
			resp.Body.Close()
			return -1, false
		}
		resp.Body.Close()
		count += len(body.Data)
		if !body.HasMore || len(body.Data) == 0 {
			break
		}
		startingAfter = body.Data[len(body.Data)-1].ID
	}
	return count, true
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
