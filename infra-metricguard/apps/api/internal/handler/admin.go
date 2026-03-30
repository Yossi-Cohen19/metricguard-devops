package handler

import (
	"context"
	"log/slog"
	"net/http"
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

type adminMetrics struct {
	TotalOrgs  int        `json:"total_orgs"`
	TotalScans int        `json:"total_scans"`
	TopOrgs    []topOrg   `json:"top_orgs"`
}

type topOrg struct {
	OrgID     string  `json:"org_id"`
	Tier      string  `json:"tier"`
	ScanCount int     `json:"scan_count"`
	TotalCost float64 `json:"total_cost"`
}

// Metrics returns aggregated platform metrics.
// GET /api/v1/admin/metrics
func (h *AdminHandler) Metrics(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var metrics adminMetrics

	// Total provisioned orgs (distinct org_ids with active licenses)
	err := h.db.QueryRow(ctx,
		`SELECT COUNT(DISTINCT org_id) FROM licenses WHERE active = true`,
	).Scan(&metrics.TotalOrgs)
	if err != nil {
		h.log.Error("admin: failed to count orgs", "error", err)
		metrics.TotalOrgs = 0
	}

	// Total SARIF scans processed (all time)
	err = h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM sarif_reports`,
	).Scan(&metrics.TotalScans)
	if err != nil {
		h.log.Error("admin: failed to count scans", "error", err)
		metrics.TotalScans = 0
	}

	// Top 5 most active orgs by scan count + total cost
	rows, err := h.db.Query(ctx, `
		SELECT
			l.org_id,
			l.tier,
			l.scan_count,
			COALESCE(SUM(f.estimated_monthly_cost) FILTER (WHERE f.status = 'open'), 0) AS total_cost
		FROM licenses l
		LEFT JOIN findings f ON f.org_id = l.org_id
		WHERE l.active = true
		GROUP BY l.org_id, l.tier, l.scan_count
		ORDER BY l.scan_count DESC
		LIMIT 5
	`)
	if err != nil {
		h.log.Error("admin: failed to query top orgs", "error", err)
	} else {
		defer rows.Close()
		for rows.Next() {
			var org topOrg
			if err := rows.Scan(&org.OrgID, &org.Tier, &org.ScanCount, &org.TotalCost); err != nil {
				continue
			}
			metrics.TopOrgs = append(metrics.TopOrgs, org)
		}
		if err := rows.Err(); err != nil {
			h.log.Error("rows iteration error in admin Metrics", "error", err)
		}
	}

	if metrics.TopOrgs == nil {
		metrics.TopOrgs = []topOrg{}
	}

	writeJSON(w, http.StatusOK, metrics)
}
