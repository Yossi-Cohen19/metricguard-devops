package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// HealthHandler provides liveness and readiness endpoints.
type HealthHandler struct {
	db      *pgxpool.Pool
	appPool *pgxpool.Pool // optional RLS request-role pool (B-2 / rank=32)
}

// NewHealthHandler creates a new HealthHandler.
//
// Audit batch rank=32 — when an RLS request-role pool is configured,
// pass it as appPool so Readiness pings BOTH the BYPASSRLS master pool
// AND the request-role pool. Without this, a credentials-rotation or
// pool-exhaustion event on the RLS pool would leave the master pool
// healthy and Readiness reporting 200 — k8s would keep routing tenant
// traffic at the pod even though every tenant SELECT was failing.
// appPool may be nil when RLS is not configured.
func NewHealthHandler(db *pgxpool.Pool, appPool *pgxpool.Pool) *HealthHandler {
	return &HealthHandler{db: db, appPool: appPool}
}

// Liveness returns 200 if the process is alive.
func (h *HealthHandler) Liveness(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "alive"})
}

// Readiness returns 200 only when every configured pool is reachable
// within the per-pool timeout. Tenant traffic uses appPool (when set);
// public/cross-org routes use the master pool. Either being unreachable
// must take the pod out of k8s rotation.
func (h *HealthHandler) Readiness(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	// rank=75: distinguish "master pool down" from "app pool down" so the
	// operator can tell which credentials/network/pool needs attention.
	if err := h.db.Ping(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"status": "not ready",
			"error":  "master_unreachable",
		})
		return
	}

	if h.appPool != nil {
		if err := h.appPool.Ping(ctx); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{
				"status": "not ready",
				"error":  "app_pool_unreachable",
			})
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	enc.Encode(v)
}
