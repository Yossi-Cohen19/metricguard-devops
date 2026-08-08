package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/metricguard/api/internal/model"
)

func TestHotspotsPreservesUnavailableTopCardinality(t *testing.T) {
	db := &captureDB{}
	h := newByOwnerHandler(db)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/hotspots", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_a"))
	rec := httptest.NewRecorder()

	h.Hotspots(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(db.lastSQL, "COALESCE(MAX(metric_cardinality), 0)") {
		t.Fatalf("withheld cardinality is still collapsed to zero:\n%s", db.lastSQL)
	}
	if !strings.Contains(db.lastSQL, "MAX(metric_cardinality)") ||
		!strings.Contains(db.lastSQL, "FILTER (WHERE metric_cardinality IS NOT NULL) AS top_cardinality") {
		t.Fatalf("nullable hotspot aggregate missing:\n%s", db.lastSQL)
	}
	if !strings.Contains(db.lastSQL, "FILTER (WHERE cost_withheld IS FALSE), 0) AS estimated_cost") {
		t.Fatalf("withheld or unknown costs still contribute to hotspot total:\n%s", db.lastSQL)
	}

	body, err := json.Marshal(model.CardinalityHotspot{})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"top_cardinality":null`) {
		t.Fatalf("withheld cardinality must remain explicit JSON null: %s", body)
	}
}
