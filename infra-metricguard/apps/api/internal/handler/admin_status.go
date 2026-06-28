package handler

import (
	"context"
	"net/http"
	"time"
)

// P5-ADMIN-009 / P5-ADMIN-007 (Batch C1): global, read-only founder status
// surfaces — which integration/LCFL providers customers have configured, and
// whether the Stripe webhook is alive.

// LcflSummary returns a per-provider count of configured + enabled
// integrations across all orgs (slack/jira plus the LCFL providers).
//
// GET /api/v1/admin/lcfl-summary
func (h *AdminHandler) LcflSummary(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT provider, COUNT(*), COUNT(*) FILTER (WHERE enabled)
		FROM integration_configs
		GROUP BY provider
		ORDER BY provider
	`)
	if err != nil {
		// Table may be absent on a fresh staging — render an empty board
		// rather than failing the dashboard.
		h.log.Warn("admin: lcfl summary (table missing?)", "error", err)
		writeJSON(w, http.StatusOK, []any{})
		return
	}
	defer rows.Close()

	type providerRow struct {
		Provider   string `json:"provider"`
		IsLcfl     bool   `json:"is_lcfl"`
		Configured int    `json:"configured"`
		Enabled    int    `json:"enabled"`
	}
	out := []providerRow{}
	for rows.Next() {
		var p providerRow
		if err := rows.Scan(&p.Provider, &p.Configured, &p.Enabled); err != nil {
			continue
		}
		p.IsLcfl = IsLcflProvider(p.Provider)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("admin: lcfl summary iteration", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// WebhookActivity returns recent successfully-processed Stripe webhook events,
// a 7-day type histogram, and the timestamp of the most recent event so the UI
// can raise a drought alarm if the webhook has gone silent.
//
// NOTE: processed_stripe_events records ONLY successfully-committed events
// (failures roll back atomically and live in Prometheus/logs, not SQL), so this
// is "activity + liveness", not failure visibility.
//
// GET /api/v1/admin/webhook-activity
func (h *AdminHandler) WebhookActivity(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	type event struct {
		EventID    string    `json:"event_id"`
		EventType  string    `json:"event_type"`
		ReceivedAt time.Time `json:"received_at"`
	}
	type bucket struct {
		EventType string `json:"event_type"`
		Count     int    `json:"count"`
	}

	// last_event_at: NULL (nil) when the table is empty; an error means the
	// table is absent → render the empty/never state.
	var lastEvent *time.Time
	if err := h.db.QueryRow(ctx,
		`SELECT MAX(received_at) FROM processed_stripe_events`,
	).Scan(&lastEvent); err != nil {
		h.log.Warn("admin: webhook activity (table missing?)", "error", err)
		writeJSON(w, http.StatusOK, map[string]any{
			"last_event_at":     nil,
			"recent":            []event{},
			"type_histogram_7d": []bucket{},
		})
		return
	}

	recent := []event{}
	if rows, qerr := h.db.Query(ctx, `
		SELECT event_id, event_type, received_at
		FROM processed_stripe_events
		ORDER BY received_at DESC LIMIT 20
	`); qerr == nil {
		for rows.Next() {
			var e event
			if err := rows.Scan(&e.EventID, &e.EventType, &e.ReceivedAt); err == nil {
				recent = append(recent, e)
			}
		}
		// Best-effort enrichment (the drought signal comes from the MAX query
		// above), so a mid-iteration error logs rather than failing the card.
		if err := rows.Err(); err != nil {
			h.log.Warn("admin: webhook activity recent iteration", "error", err)
		}
		rows.Close()
	}

	hist := []bucket{}
	if rows, qerr := h.db.Query(ctx, `
		SELECT event_type, COUNT(*)
		FROM processed_stripe_events
		WHERE received_at > NOW() - INTERVAL '7 days'
		GROUP BY event_type
		ORDER BY COUNT(*) DESC
	`); qerr == nil {
		for rows.Next() {
			var b bucket
			if err := rows.Scan(&b.EventType, &b.Count); err == nil {
				hist = append(hist, b)
			}
		}
		if err := rows.Err(); err != nil {
			h.log.Warn("admin: webhook activity histogram iteration", "error", err)
		}
		rows.Close()
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"last_event_at":     lastEvent,
		"recent":            recent,
		"type_histogram_7d": hist,
	})
}
