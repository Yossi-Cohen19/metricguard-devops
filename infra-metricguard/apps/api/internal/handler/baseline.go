package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// BaselineHandler manages baseline fingerprint sets.
type BaselineHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
}

// NewBaselineHandler creates a new BaselineHandler.
func NewBaselineHandler(db *pgxpool.Pool, log *slog.Logger) *BaselineHandler {
	return &BaselineHandler{db: db, log: log}
}

// List returns all baselines for the authenticated org.
// GET /api/v1/baselines
func (h *BaselineHandler) List(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT id, org_id, repository, branch, fingerprints, created_at
		FROM baselines WHERE org_id = $1
		ORDER BY created_at DESC LIMIT 50`,
		orgID,
	)
	if err != nil {
		h.log.Error("failed to query baselines", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	var baselines []model.Baseline
	for rows.Next() {
		var b model.Baseline
		if err := rows.Scan(&b.ID, &b.OrgID, &b.Repository, &b.Branch, &b.Fingerprints, &b.CreatedAt); err != nil {
			continue
		}
		baselines = append(baselines, b)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("rows iteration error in baseline List", "error", err)
	}

	if baselines == nil {
		baselines = []model.Baseline{}
	}

	writeJSON(w, http.StatusOK, baselines)
}

// baselineUploadMaxBytes caps the request body for POST
// /api/v1/baselines at 1 MiB. A SARIF fingerprint is 16 hex chars
// (~24 bytes after JSON quoting) — 1 MiB ≈ 40k fingerprints, which is
// well over the per-org cap below. (G1-09)
const baselineUploadMaxBytes = 1 << 20

// baselineMaxFingerprints bounds the per-baseline fingerprint count.
// SARIFParser.loadBaseline rebuilds a `map[string]bool` per upload,
// so an attacker (or buggy CLI) holding a valid key could dump
// millions of bogus fingerprints and amplify the cost of every
// subsequent SARIF upload. 100k is well above any legitimate
// monorepo's open-finding baseline. (G1-09)
const baselineMaxFingerprints = 100_000

// Upload stores a new baseline fingerprint set.
// POST /api/v1/baselines
func (h *BaselineHandler) Upload(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, baselineUploadMaxBytes)
	var req model.BaselineUploadRequest
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large (max 1MiB)"})
		return
	}

	if req.Repository == "" || len(req.Fingerprints) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repository and fingerprints required"})
		return
	}

	if len(req.Fingerprints) > baselineMaxFingerprints {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": fmt.Sprintf("max %d fingerprints per baseline (got %d)", baselineMaxFingerprints, len(req.Fingerprints)),
		})
		return
	}

	// De-duplicate. Two fingerprints repeated in the same upload are
	// no more useful than one, and `SARIFParser.loadBaseline` reads
	// them into a `map[string]bool` per scan — keeping them unique
	// on write saves space + per-scan amortised cost.
	if len(req.Fingerprints) > 1 {
		seen := make(map[string]struct{}, len(req.Fingerprints))
		deduped := req.Fingerprints[:0]
		for _, fp := range req.Fingerprints {
			if _, ok := seen[fp]; ok {
				continue
			}
			seen[fp] = struct{}{}
			deduped = append(deduped, fp)
		}
		req.Fingerprints = deduped
	}

	if req.Branch == "" {
		req.Branch = "main"
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	fingerprintsJSON, err := json.Marshal(req.Fingerprints)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid fingerprints"})
		return
	}

	// G4-17: UNIQUE (org_id, repository, branch) lets us upsert
	// instead of always-INSERT. Older rows were never read (loadBaseline
	// already picks the newest) — DO UPDATE collapses them in place.
	var id string
	err = h.db.QueryRow(ctx, `
		INSERT INTO baselines (org_id, repository, branch, fingerprints)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (org_id, repository, branch) DO UPDATE
		   SET fingerprints = EXCLUDED.fingerprints,
		       created_at   = NOW()
		RETURNING id`,
		orgID, req.Repository, req.Branch, fingerprintsJSON,
	).Scan(&id)
	if err != nil {
		h.log.Error("failed to store baseline", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store baseline"})
		return
	}

	h.log.Info("baseline stored", "id", id, "org_id", orgID, "repo", req.Repository, "fingerprints", len(req.Fingerprints))

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":           id,
		"fingerprints": len(req.Fingerprints),
		"message":      "baseline stored successfully",
	})
}
