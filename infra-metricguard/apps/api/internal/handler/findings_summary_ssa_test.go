package handler_test

import (
	"encoding/json"
	"testing"

	"github.com/metricguard/api/internal/model"
)

func TestFindingSummaryCarriesClassificationAndSSASink(t *testing.T) {
	row := model.FindingSummary{
		ID:                   "f-1",
		RuleID:               "MG-GO-SSA-HTTP-RESP-007",
		Severity:             "critical",
		Message:              "unbounded user_id label",
		Repository:           "orders-api",
		FilePath:             "internal/billing/meter.go",
		StartLine:            42,
		EndLine:              42,
		CodeSnippet:          "counter.WithLabelValues(userID).Inc()",
		Confidence:           0.93,
		EstimatedMonthlyCost: 1847.0,
		Status:               "open",
	}
	row.Classification = "TRUE_DANGER"
	row.SSASink = "prometheus.NewCounterVec"

	b, err := json.Marshal(row)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var back map[string]any
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if back["classification"] != "TRUE_DANGER" {
		t.Fatalf("expected classification field, got %v", back["classification"])
	}
	if back["ssa_sink"] != "prometheus.NewCounterVec" {
		t.Fatalf("expected ssa_sink field, got %v", back["ssa_sink"])
	}
	if back["start_line"] != float64(42) || back["code_snippet"] != "counter.WithLabelValues(userID).Inc()" {
		t.Fatalf("expected line/snippet fields, got %v", back)
	}

	// Omitempty must hide both fields when blank — protects the +20 bytes-per-row budget.
	row.Classification = ""
	row.SSASink = ""
	row.CodeSnippet = ""
	b2, _ := json.Marshal(row)
	var back2 map[string]any
	_ = json.Unmarshal(b2, &back2)
	if _, ok := back2["classification"]; ok {
		t.Fatalf("empty classification must be omitted, got %v", back2)
	}
	if _, ok := back2["ssa_sink"]; ok {
		t.Fatalf("empty ssa_sink must be omitted, got %v", back2)
	}
}
