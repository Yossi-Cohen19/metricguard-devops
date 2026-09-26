package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/metricguard/api/internal/model"
	"github.com/metricguard/api/internal/parser"
)

// BaselineHandler manages baseline fingerprint sets.
type BaselineHandler struct {
	db  DB
	log *slog.Logger
}

// NewBaselineHandler creates a new BaselineHandler.
func NewBaselineHandler(db DB, log *slog.Logger) *BaselineHandler {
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
		SELECT id, org_id, repository, branch, fingerprints, occurrence_keys,
		       occurrence_keys_created_at, created_at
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
		var (
			b              model.Baseline
			rawOccurrences []byte
			occCreatedAt   *time.Time
		)
		if err := rows.Scan(&b.ID, &b.OrgID, &b.Repository, &b.Branch, &b.Fingerprints,
			&rawOccurrences, &occCreatedAt, &b.CreatedAt); err != nil {
			continue
		}
		// List what the SARIF parser will apply: occurrence keys only while
		// they belong to the row's latest upload (parser.OccurrenceKeysCurrent);
		// NULL keys (a legacy baseline) list none.
		if rawOccurrences != nil {
			if parser.OccurrenceKeysCurrent(rawOccurrences, occCreatedAt, b.CreatedAt) {
				if err := json.Unmarshal(rawOccurrences, &b.Occurrences); err != nil {
					// The parser applies no baseline for such a row; list it
					// without occurrences rather than hiding it.
					h.log.Error("unreadable baseline occurrence_keys", "id", b.ID, "error", err)
					b.Occurrences = nil
				}
			} else {
				b.OccurrenceKeysStale = true
			}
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
// well over the per-org cap below. (G1-09) An occurrence entry
// ({"fingerprint":…,"occurrence_key":…} with two 16-hex values) is ~70
// bytes, so the same cap admits ~15k occurrences per baseline.
const baselineUploadMaxBytes = 1 << 20

// baselineMaxFingerprints bounds the per-baseline fingerprint count.
// SARIFParser.loadBaseline rebuilds a `map[string]bool` per upload,
// so an attacker (or buggy CLI) holding a valid key could dump
// millions of bogus fingerprints and amplify the cost of every
// subsequent SARIF upload. 100k is well above any legitimate
// monorepo's open-finding baseline. (G1-09) The same bound applies to
// occurrences, which the parser loads into the same kind of map.
const baselineMaxFingerprints = 100_000

// normalizedBaseline is a validated, deduplicated baseline upload.
type normalizedBaseline struct {
	fingerprints []string
	// occurrences is nil for a legacy fingerprint-only upload (stored as SQL
	// NULL). When non-nil it is the only suppression authority for the
	// baseline and fingerprints is exactly the set of fingerprints it covers.
	occurrences []model.BaselineOccurrence
}

func (n normalizedBaseline) matching() string {
	if n.occurrences != nil {
		return parser.BaselineMatchingOccurrence
	}
	return parser.BaselineMatchingLegacyFingerprint
}

// normalizeBaselineUpload validates and de-duplicates a baseline upload.
//
// R7-015: an upload that carries `occurrences` gets per-occurrence matching —
// each (fingerprint, occurrence_key) pair suppresses exactly the sink it names
// (the key is SARIF partialFingerprints.primaryLocationLineHash). An upload
// with only `fingerprints` (older clients) stays a legacy fingerprint-only
// baseline. When both are sent, every fingerprint must be covered by an
// occurrence: an occurrence baseline never suppresses on fingerprint
// membership, so a bare fingerprint in it would be stored but never honored.
func normalizeBaselineUpload(req model.BaselineUploadRequest) (normalizedBaseline, error) {
	if len(req.Fingerprints) > baselineMaxFingerprints {
		return normalizedBaseline{}, fmt.Errorf("max %d fingerprints per baseline (got %d)", baselineMaxFingerprints, len(req.Fingerprints))
	}
	if len(req.Occurrences) > baselineMaxFingerprints {
		return normalizedBaseline{}, fmt.Errorf("max %d occurrences per baseline (got %d)", baselineMaxFingerprints, len(req.Occurrences))
	}

	// De-duplicate. Two fingerprints repeated in the same upload are
	// no more useful than one, and `SARIFParser.loadBaseline` reads
	// them into a map per scan — keeping them unique on write saves
	// space + per-scan amortised cost.
	fingerprints := make([]string, 0, len(req.Fingerprints))
	seenFP := make(map[string]struct{}, len(req.Fingerprints))
	for _, fp := range req.Fingerprints {
		if _, ok := seenFP[fp]; ok {
			continue
		}
		seenFP[fp] = struct{}{}
		fingerprints = append(fingerprints, fp)
	}

	if len(req.Occurrences) == 0 {
		if len(fingerprints) == 0 {
			return normalizedBaseline{}, errors.New("fingerprints or occurrences required")
		}
		return normalizedBaseline{fingerprints: fingerprints}, nil
	}

	occurrences := make([]model.BaselineOccurrence, 0, len(req.Occurrences))
	seenOcc := make(map[model.BaselineOccurrence]struct{}, len(req.Occurrences))
	coveredFP := make(map[string]struct{})
	occurrenceFPs := make([]string, 0)
	for _, o := range req.Occurrences {
		if o.Fingerprint == "" || o.OccurrenceKey == "" {
			return normalizedBaseline{}, errors.New("every occurrence needs a fingerprint and an occurrence_key")
		}
		if _, ok := seenOcc[o]; ok {
			continue
		}
		seenOcc[o] = struct{}{}
		occurrences = append(occurrences, o)
		if _, ok := coveredFP[o.Fingerprint]; !ok {
			coveredFP[o.Fingerprint] = struct{}{}
			occurrenceFPs = append(occurrenceFPs, o.Fingerprint)
		}
	}
	for _, fp := range fingerprints {
		if _, ok := coveredFP[fp]; !ok {
			return normalizedBaseline{}, fmt.Errorf("fingerprint %q has no occurrence; an occurrence baseline suppresses only the occurrences it lists", fp)
		}
	}
	return normalizedBaseline{fingerprints: occurrenceFPs, occurrences: occurrences}, nil
}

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

	if req.Repository == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repository and fingerprints (or occurrences) required"})
		return
	}

	baseline, err := normalizeBaselineUpload(req)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	// Trimmed exactly as the SARIF parser trims the upload branch it looks
	// the baseline up by, so a padded name cannot store an unreachable row.
	req.Branch = strings.TrimSpace(req.Branch)
	if req.Branch == "" {
		req.Branch = model.DefaultBaselineBranch
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	fingerprintsJSON, err := json.Marshal(baseline.fingerprints)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid fingerprints"})
		return
	}
	// SQL NULL for a legacy upload: the parser reads NULL as "fingerprint-only
	// baseline". The ON CONFLICT branch overwrites the column too, so a legacy
	// re-upload clears occurrence keys left by an earlier occurrence upload
	// instead of letting them outrank the new fingerprint set.
	var occurrencesJSON any
	if baseline.occurrences != nil {
		raw, err := json.Marshal(baseline.occurrences)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid occurrences"})
			return
		}
		occurrencesJSON = raw
	}

	// G4-17: UNIQUE (org_id, repository, branch) lets us upsert
	// instead of always-INSERT. The parser reads exactly one row per
	// (org, repository, branch) — DO UPDATE collapses replays in place.
	//
	// occurrence_keys_created_at and created_at come from the SAME NOW()
	// (one statement, one transaction timestamp), so they are equal exactly
	// when the keys belong to this upload. A writer without occurrence support
	// (an old pod, a rolled-back image) moves created_at alone, and readers
	// then ignore the keys (parser.OccurrenceKeysCurrent).
	var id string
	err = h.db.QueryRow(ctx, `
		INSERT INTO baselines (org_id, repository, branch, fingerprints,
		                       occurrence_keys, occurrence_keys_created_at, created_at)
		VALUES ($1, $2, $3, $4, $5::jsonb,
		        CASE WHEN $5::jsonb IS NULL THEN NULL ELSE NOW() END, NOW())
		ON CONFLICT (org_id, repository, branch) DO UPDATE
		   SET fingerprints               = EXCLUDED.fingerprints,
		       occurrence_keys            = EXCLUDED.occurrence_keys,
		       occurrence_keys_created_at = EXCLUDED.occurrence_keys_created_at,
		       created_at                 = EXCLUDED.created_at
		RETURNING id`,
		orgID, req.Repository, req.Branch, fingerprintsJSON, occurrencesJSON,
	).Scan(&id)
	if err != nil {
		h.log.Error("failed to store baseline", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store baseline"})
		return
	}

	h.log.Info("baseline stored", "id", id, "org_id", orgID, "repo", req.Repository,
		"branch", req.Branch, "fingerprints", len(baseline.fingerprints),
		"occurrences", len(baseline.occurrences), "matching", baseline.matching())

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":           id,
		"branch":       req.Branch,
		"fingerprints": len(baseline.fingerprints),
		"occurrences":  len(baseline.occurrences),
		"matching":     baseline.matching(),
		"message":      "baseline stored successfully",
	})
}
