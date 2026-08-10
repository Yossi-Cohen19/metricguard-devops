package handler

import (
	"encoding/json"
	"testing"

	"github.com/metricguard/api/internal/model"
)

// Legacy aggregate payloads remain decodable because the monetary coverage
// fields are additive. Re-encoding emits the new receipts without changing
// any legacy numeric or identity field.
func TestMonetaryMarkerJSONIsAdditive(t *testing.T) {
	t.Run("team-summary", func(t *testing.T) {
		const legacy = `{"name":"team-a","display_name":"Team A","total_findings":4,"critical_count":1,"high_count":2,"estimated_cost":125.5,"top_repository":"repo-a"}`
		var got model.TeamSummary
		if err := json.Unmarshal([]byte(legacy), &got); err != nil {
			t.Fatalf("decode legacy TeamSummary: %v", err)
		}
		if got.Name != "team-a" || got.EstimatedCost != 125.5 || got.TotalFindings != 4 {
			t.Fatalf("legacy fields changed: %+v", got)
		}
		assertAdditiveJSONKeys(t, got, "cost_withheld_count", "cost_unknown_count")
	})

	t.Run("timeline", func(t *testing.T) {
		const legacy = `{"date":"2026-08-09","total_cost":50,"open_findings":3,"resolved_findings":1,"suppressed_count":2}`
		var got model.TimelinePoint
		if err := json.Unmarshal([]byte(legacy), &got); err != nil {
			t.Fatalf("decode legacy TimelinePoint: %v", err)
		}
		if got.Date != "2026-08-09" || got.TotalCost != 50 || got.OpenFindings != 3 {
			t.Fatalf("legacy fields changed: %+v", got)
		}
		assertAdditiveJSONKeys(t, got, "open_cost_withheld_count", "open_cost_unknown_count")
	})

	t.Run("admin", func(t *testing.T) {
		const legacy = `{"total_orgs":1,"total_scans":2,"top_orgs":[{"org_id":"org-a","tier":"enterprise","scan_count":2,"total_cost":75}],"open_findings":3,"total_estimated_waste_usd":75,"total_saved_usd":20}`
		var got adminMetrics
		if err := json.Unmarshal([]byte(legacy), &got); err != nil {
			t.Fatalf("decode legacy adminMetrics: %v", err)
		}
		if got.TotalOrgs != 1 || got.TotalEstimatedWasteUSD != 75 || len(got.TopOrgs) != 1 || got.TopOrgs[0].TotalCost != 75 {
			t.Fatalf("legacy fields changed: %+v", got)
		}
		assertAdditiveJSONKeys(t, got,
			"open_cost_withheld_count", "open_cost_unknown_count",
			"resolved_cost_withheld_count", "resolved_cost_unknown_count")
		assertAdditiveJSONKeys(t, got.TopOrgs[0],
			"open_findings", "open_cost_withheld_count", "open_cost_unknown_count")
	})
}

func assertAdditiveJSONKeys(t *testing.T, value any, keys ...string) {
	t.Helper()
	body, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("marshal additive payload: %v", err)
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(body, &object); err != nil {
		t.Fatalf("decode additive payload: %v", err)
	}
	for _, key := range keys {
		if _, ok := object[key]; !ok {
			t.Fatalf("additive payload missing %q: %s", key, body)
		}
	}
}
