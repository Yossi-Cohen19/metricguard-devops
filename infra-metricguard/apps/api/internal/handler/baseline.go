package handler

import (
	"context"
	"encoding/json"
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

// Upload stores a new baseline fingerprint set.
// POST /api/v1/baselines
func (h *BaselineHandler) Upload(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	var req model.BaselineUploadRequest
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}

	if req.Repository == "" || len(req.Fingerprints) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repository and fingerprints required"})
		return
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

	var id string
	err = h.db.QueryRow(ctx, `
		INSERT INTO baselines (org_id, repository, branch, fingerprints)
		VALUES ($1, $2, $3, $4)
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
