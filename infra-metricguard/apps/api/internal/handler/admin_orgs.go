package handler

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/metricguard/api/internal/license"
)

// P5-ADMIN-004 (Batch B-2): founder customer/org/payer search + list.
//
// GET /api/v1/admin/orgs?q=&tier=&filter=&limit=
//
// Reuses the RecentOrgs query shape with an optional filter. Free-text `q`
// matches an exact org_id, an org_name substring, or a license key (by SHA-256
// hash, so a founder can paste a key from a support ticket). tier/filter come
// from the dashboard KPI card links (?tier=enterprise, ?filter=past_due, ...).

type adminOrgRow struct {
	OrgID         string    `json:"org_id"`
	OrgName       string    `json:"org_name"`
	Tier          string    `json:"tier"`
	Credits       int       `json:"credits"`
	PaymentStatus string    `json:"payment_status"`
	Active        bool      `json:"active"`
	CreatedAt     time.Time `json:"created_at"`
}

// buildAdminOrgsFilter builds the optional WHERE suffix for the org search/list
// and its args for the org search/list query. The free-text q is fully
// parameterized; tier/filter are matched against a fixed allowlist and emitted
// as literals (never interpolated user input), so the only injection surface —
// q — never reaches the SQL string. Returns ("", nil) when nothing filters.
func buildAdminOrgsFilter(q, tier, filter string) (string, []any) {
	var clauses []string
	var args []any

	if s := strings.TrimSpace(q); s != "" {
		i1 := len(args) + 1
		args = append(args, s)
		i2 := len(args) + 1
		args = append(args, "%"+s+"%")
		i3 := len(args) + 1
		args = append(args, license.HashKey(s))
		clauses = append(clauses, fmt.Sprintf(
			"(org_id = $%d OR org_name ILIKE $%d OR key_hash = $%d)", i1, i2, i3))
	}

	switch tier {
	case "enterprise":
		clauses = append(clauses, "tier = 'enterprise'")
	case "credits":
		clauses = append(clauses, "tier IN ('credits', 'basic')")
	}

	switch filter {
	case "active":
		clauses = append(clauses, "active = true")
	case "inactive":
		clauses = append(clauses, "active = false")
	case "past_due":
		clauses = append(clauses, "payment_status = 'past_due'")
	}

	if len(clauses) == 0 {
		return "", nil
	}
	return " AND " + strings.Join(clauses, " AND "), args
}

// ListOrgs returns the founder org search/list results.
func (h *AdminHandler) ListOrgs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	tier := r.URL.Query().Get("tier")
	filter := r.URL.Query().Get("filter")

	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	where, args := buildAdminOrgsFilter(q, tier, filter)
	sql := `
		SELECT org_id, COALESCE(NULLIF(org_name, ''), '(unnamed)'), tier,
		       credits, COALESCE(payment_status, ''), active, created_at
		FROM licenses WHERE true` + where + `
		ORDER BY created_at DESC LIMIT $` + strconv.Itoa(len(args)+1)
	args = append(args, limit)

	rows, err := h.db.Query(ctx, sql, args...)
	if err != nil {
		h.log.Error("admin: list orgs", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer rows.Close()

	out := []adminOrgRow{}
	for rows.Next() {
		var o adminOrgRow
		if err := rows.Scan(&o.OrgID, &o.OrgName, &o.Tier, &o.Credits, &o.PaymentStatus, &o.Active, &o.CreatedAt); err != nil {
			continue
		}
		out = append(out, o)
	}
	// Fail loudly on a mid-iteration error (e.g. a dropped connection): rows.Next()
	// returning false otherwise looks identical to a clean end-of-results, which
	// would serve a truncated list to the founder as if it were complete.
	if err := rows.Err(); err != nil {
		h.log.Error("admin: list orgs iteration", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	writeJSON(w, http.StatusOK, out)
}
