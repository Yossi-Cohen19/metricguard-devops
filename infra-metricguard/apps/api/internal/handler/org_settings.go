package handler

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const orgSettingsMaxBytes = 32 << 10 // 32 KiB

const (
	maxRegisteredUsers = int64(1_000_000_000)
	maxTenants         = int64(100_000_000)
	maxDailyRequests   = int64(10_000_000_000)
	maxFleetSize       = int64(10_000_000)
	maxDistinctRoutes  = int64(100_000_000)
	maxArchetypeValue  = int64(10_000_000_000)
)

var validImpactArchetypes = map[string]struct{}{
	"uuid_request_id":  {},
	"email":            {},
	"user_id":          {},
	"tenant_id":        {},
	"session_id":       {},
	"url_path":         {},
	"hostname":         {},
	"dynamic_template": {},
	"unknown_dynamic":  {},
	"environment":      {},
	"http_status":      {},
	"http_method":      {},
}

type OrgScaleProfile struct {
	RegisteredUsers    *int64           `json:"registered_users,omitempty"`
	Tenants            *int64           `json:"tenants,omitempty"`
	DailyRequests      *int64           `json:"daily_requests,omitempty"`
	FleetSize          *int64           `json:"fleet_size,omitempty"`
	DistinctRoutes     *int64           `json:"distinct_routes,omitempty"`
	ArchetypeOverrides map[string]int64 `json:"archetype_overrides,omitempty"`
}

type orgScaleProfileInput struct {
	RegisteredUsers    *int64            `json:"registered_users,omitempty"`
	Tenants            *int64            `json:"tenants,omitempty"`
	DailyRequests      *int64            `json:"daily_requests,omitempty"`
	FleetSize          *int64            `json:"fleet_size,omitempty"`
	DistinctRoutes     *int64            `json:"distinct_routes,omitempty"`
	ArchetypeOverrides map[string]*int64 `json:"archetype_overrides,omitempty"`
}

type OrgSettingsResponse struct {
	ScaleProfile OrgScaleProfile `json:"scale_profile"`
	UpdatedAt    *time.Time      `json:"updated_at,omitempty"`
	UpdatedBy    string          `json:"updated_by,omitempty"`
}

type OrgSettingsHandler struct {
	db                 DB
	log                *slog.Logger
	internalProxyToken string
}

func NewOrgSettingsHandler(db DB, log *slog.Logger, internalProxyToken ...string) *OrgSettingsHandler {
	token := ""
	if len(internalProxyToken) > 0 {
		token = strings.TrimSpace(internalProxyToken[0])
	}
	return &OrgSettingsHandler{db: db, log: log, internalProxyToken: token}
}

func (h *OrgSettingsHandler) requireDashboardMutationProxy(w http.ResponseWriter, r *http.Request) bool {
	if h.internalProxyToken == "" {
		return true
	}
	provided := strings.TrimSpace(r.Header.Get("X-Internal-Provision-Token"))
	if subtle.ConstantTimeCompare([]byte(provided), []byte(h.internalProxyToken)) != 1 {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
		return false
	}
	return true
}

// GET /api/v1/org/settings
func (h *OrgSettingsHandler) Get(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	resp, err := h.load(ctx, orgID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusOK, OrgSettingsResponse{ScaleProfile: OrgScaleProfile{}})
		return
	}
	if err != nil {
		h.log.Error("org settings: get failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "settings query failed"})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// PATCH /api/v1/org/settings
func (h *OrgSettingsHandler) Patch(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}
	if !h.requireDashboardMutationProxy(w, r) {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, orgSettingsMaxBytes)
	var req struct {
		ScaleProfile json.RawMessage `json:"scale_profile"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large"})
		return
	}
	if len(req.ScaleProfile) == 0 || string(req.ScaleProfile) == "null" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "scale_profile required"})
		return
	}
	profile, err := normalizeScaleProfileJSON(req.ScaleProfile)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	profileBytes, _ := json.Marshal(profile)

	actor := strings.TrimSpace(r.Header.Get("X-MG-Actor-User-ID"))
	if actor == "" {
		actor = "dashboard"
	}
	if len(actor) > 200 {
		actor = actor[:200]
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("org settings: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "settings update failed"})
		return
	}
	defer tx.Rollback(ctx)

	var beforeRaw []byte
	var beforeUpdatedBy string
	var beforeUpdatedAt time.Time
	hadBefore := true
	err = tx.QueryRow(ctx,
		`SELECT scale_profile, updated_by, updated_at FROM org_settings WHERE org_id = $1 FOR UPDATE`,
		orgID,
	).Scan(&beforeRaw, &beforeUpdatedBy, &beforeUpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		beforeRaw = []byte(`{}`)
		hadBefore = false
	} else if err != nil {
		h.log.Error("org settings: read existing", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "settings update failed"})
		return
	}

	if _, err := tx.Exec(ctx,
		`INSERT INTO org_settings (org_id, scale_profile, updated_by, updated_at)
		 VALUES ($1, $2, $3, NOW())
		 ON CONFLICT (org_id) DO UPDATE
		    SET scale_profile = EXCLUDED.scale_profile,
		        updated_by = EXCLUDED.updated_by,
		        updated_at = NOW()`,
		orgID, profileBytes, actor,
	); err != nil {
		h.log.Error("org settings: upsert failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "settings update failed"})
		return
	}

	beforeStatePayload := map[string]any{
		"scale_profile": json.RawMessage(beforeRaw),
	}
	if hadBefore {
		beforeStatePayload["updated_by"] = beforeUpdatedBy
		beforeStatePayload["updated_at"] = beforeUpdatedAt
	}
	beforeState := jsonState(beforeStatePayload)
	afterState := jsonState(map[string]any{
		"scale_profile": profile,
		"updated_by":    actor,
	})
	if _, err := tx.Exec(ctx,
		`INSERT INTO admin_audit_log
			(action_id, actor_user_id, org_id, action, reason, before_state, after_state)
		 VALUES (gen_random_uuid()::text, $1, $2, 'org.scale_profile.update',
		         'updated organisation scale profile', $3, $4)`,
		actor, orgID, beforeState, afterState,
	); err != nil {
		h.log.Error("org settings: audit insert failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "settings update failed"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("org settings: commit failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "settings update failed"})
		return
	}

	resp, err := h.load(ctx, orgID)
	if err != nil {
		h.log.Error("org settings: post-update load failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusOK, OrgSettingsResponse{ScaleProfile: profile, UpdatedBy: actor})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *OrgSettingsHandler) load(ctx context.Context, orgID string) (OrgSettingsResponse, error) {
	var raw []byte
	var updatedAt time.Time
	var updatedBy string
	if err := h.db.QueryRow(ctx,
		`SELECT scale_profile, updated_at, updated_by FROM org_settings WHERE org_id = $1`,
		orgID,
	).Scan(&raw, &updatedAt, &updatedBy); err != nil {
		return OrgSettingsResponse{}, err
	}
	profile, err := normalizeScaleProfileJSON(raw)
	if err != nil {
		return OrgSettingsResponse{}, err
	}
	return OrgSettingsResponse{ScaleProfile: profile, UpdatedAt: &updatedAt, UpdatedBy: updatedBy}, nil
}

func normalizeScaleProfileJSON(raw []byte) (OrgScaleProfile, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(raw, &top); err != nil {
		return OrgScaleProfile{}, errors.New("scale_profile must be an object")
	}
	for key := range top {
		switch key {
		case "registered_users", "tenants", "daily_requests", "fleet_size", "distinct_routes", "archetype_overrides":
		default:
			return OrgScaleProfile{}, fmt.Errorf("unknown scale_profile field %q", key)
		}
	}

	var input orgScaleProfileInput
	if err := json.Unmarshal(raw, &input); err != nil {
		return OrgScaleProfile{}, errors.New("scale_profile must be an object")
	}

	out := OrgScaleProfile{}
	if input.RegisteredUsers != nil {
		v, err := validateScaleQuantity("registered_users", *input.RegisteredUsers, maxRegisteredUsers)
		if err != nil {
			return OrgScaleProfile{}, err
		}
		out.RegisteredUsers = &v
	}
	if input.Tenants != nil {
		v, err := validateScaleQuantity("tenants", *input.Tenants, maxTenants)
		if err != nil {
			return OrgScaleProfile{}, err
		}
		out.Tenants = &v
	}
	if input.DailyRequests != nil {
		v, err := validateScaleQuantity("daily_requests", *input.DailyRequests, maxDailyRequests)
		if err != nil {
			return OrgScaleProfile{}, err
		}
		out.DailyRequests = &v
	}
	if input.FleetSize != nil {
		v, err := validateScaleQuantity("fleet_size", *input.FleetSize, maxFleetSize)
		if err != nil {
			return OrgScaleProfile{}, err
		}
		out.FleetSize = &v
	}
	if input.DistinctRoutes != nil {
		v, err := validateScaleQuantity("distinct_routes", *input.DistinctRoutes, maxDistinctRoutes)
		if err != nil {
			return OrgScaleProfile{}, err
		}
		out.DistinctRoutes = &v
	}
	if input.ArchetypeOverrides != nil {
		out.ArchetypeOverrides = map[string]int64{}
		for key, ptr := range input.ArchetypeOverrides {
			archetype := strings.TrimSpace(key)
			if _, ok := validImpactArchetypes[archetype]; !ok {
				return OrgScaleProfile{}, fmt.Errorf("unknown archetype override %q", key)
			}
			if ptr == nil {
				continue
			}
			v, err := validateScaleQuantity("archetype_overrides."+archetype, *ptr, maxArchetypeValue)
			if err != nil {
				return OrgScaleProfile{}, err
			}
			out.ArchetypeOverrides[archetype] = v
		}
		if len(out.ArchetypeOverrides) == 0 {
			out.ArchetypeOverrides = nil
		}
	}
	return out, nil
}

func validateScaleQuantity(name string, value int64, max int64) (int64, error) {
	if value <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", name)
	}
	if value > max {
		return 0, fmt.Errorf("%s must be <= %d", name, max)
	}
	return value, nil
}
