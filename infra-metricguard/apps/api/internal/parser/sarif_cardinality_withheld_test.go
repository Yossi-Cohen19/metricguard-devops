package parser

import (
	"encoding/json"
	"testing"
)

// The CLI emits JSON null for series/cardinality fields whose estimate it
// deliberately WITHHELD (the same contract migration 047 + the pointer
// monetary fields established for estimated_monthly_cost). These pins hold
// the series/cardinality half: null must decode cleanly to nil (not a
// confident 0), a genuine 0 must stay a non-nil 0, and legacy payloads that
// post bare ints must keep working unchanged.

func i64(v int64) *int64 { return &v }

func TestNullCardinalityDecodesAsNilNotZero(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{
				// MetricCardinality / AssumedCardinality left nil == JSON
				// null on the wire: the producer withheld the estimate.
				Platform:        "prometheus",
				RiskDescription: "withheld",
			},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("null cardinality must not fail parsing: %v", err)
	}
	if f.MetricCardinality != nil {
		t.Fatalf("withheld metric_cardinality must stay nil (SQL NULL), got %v", *f.MetricCardinality)
	}
	if f.AssumedCardinality != nil {
		t.Fatalf("withheld assumed_cardinality must stay nil (SQL NULL), got %v", *f.AssumedCardinality)
	}
}

func TestGenuineZeroCardinalityIsZeroNotNil(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{
				MetricCardinality:  i64(0),
				AssumedCardinality: i64(0),
			},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.MetricCardinality == nil || *f.MetricCardinality != 0 {
		t.Fatalf("an explicit 0 is a real measurement, not a withhold: got %v", f.MetricCardinality)
	}
	if f.AssumedCardinality == nil || *f.AssumedCardinality != 0 {
		t.Fatalf("an explicit assumed 0 must survive as non-nil 0, got %v", f.AssumedCardinality)
	}
}

func TestNilAssumedCardinalityFallsBackToMetricCardinality(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{
				MetricCardinality: i64(5000),
				// AssumedCardinality absent → falls back to metric.
			},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.AssumedCardinality == nil || *f.AssumedCardinality != 5000 {
		t.Fatalf("nil assumed_cardinality must fall back to metric_cardinality, got %v", f.AssumedCardinality)
	}
}

// Legacy compat: old CLIs post series/cardinality as bare ints. They must
// decode and round-trip exactly as before the pointer migration.
func TestLegacyIntCardinalityPayloadStillDecodes(t *testing.T) {
	raw := []byte(`{
	  "engine_name": "metricguard",
	  "engine_version": "1.8.0",
	  "findings": [{
	    "rule_id": "MG-GO-SSA-PARAM",
	    "severity": "high",
	    "message": "dynamic label",
	    "file_path": "pkg/http/handler.go",
	    "line_number": 42,
	    "economic_impact": {
	      "estimated_monthly_cost_usd": 123.45,
	      "estimated_series_increase": 456,
	      "assumed_cardinality": 789,
	      "platform": "prometheus",
	      "risk_description": "Modeled at 789 paths"
	    }
	  }]
	}`)

	report, err := decodeReport(raw)
	if err != nil {
		t.Fatalf("legacy int payload must decode: %v", err)
	}
	p := newTestParser()
	f, err := p.resultToFinding(report.Runs[0].Results[0],
		"rep", "org", "repo", "mg", "1.8.0", "", "", nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// Native payloads carry no metric_cardinality key; the bridge falls back
	// to estimated_series_increase, exactly as the old ==0 sentinel did for
	// an absent key.
	if f.MetricCardinality == nil || *f.MetricCardinality != 456 {
		t.Fatalf("legacy estimated_series_increase must land in metric_cardinality, got %v", f.MetricCardinality)
	}
	if f.AssumedCardinality == nil || *f.AssumedCardinality != 789 {
		t.Fatalf("legacy assumed_cardinality must round-trip, got %v", f.AssumedCardinality)
	}
	if f.CostWithheld == nil || *f.CostWithheld {
		t.Fatalf("a priced legacy payload must state CostWithheld=false, got %v", f.CostWithheld)
	}
}

// Full-wire pin: a native payload with ALL series/cardinality fields null
// (the shape the ruled COST-WH withhold will emit) decodes end to end and
// reaches the row as nil/nil.
func TestNativeReportWithNullSeriesFieldsDecodes(t *testing.T) {
	raw := []byte(`{
	  "engine_name": "metricguard",
	  "engine_version": "9.9.9",
	  "findings": [{
	    "rule_id": "MG-PHP-023",
	    "severity": "critical",
	    "message": "dynamic label",
	    "file_path": "src/app.php",
	    "line_number": 42,
	    "economic_impact": {
	      "estimated_monthly_cost_usd": null,
	      "estimated_series_increase": null,
	      "raw_series_increase": null,
	      "severity_adjusted_series_increase": null,
	      "assumed_cardinality": null,
	      "platform": "prometheus",
	      "unit_price_usd": null,
	      "pricing_model": "per_series",
	      "risk_description": "Economic estimate withheld."
	    }
	  }]
	}`)

	report, err := decodeReport(raw)
	if err != nil {
		t.Fatalf("null series fields in native JSON must decode, got: %v", err)
	}
	ei := report.Runs[0].Results[0].Properties.MetricGuard.EconomicImpact
	if ei == nil {
		t.Fatal("economic_impact block dropped")
	}
	if ei.MetricCardinality != nil || ei.AssumedCardinality != nil {
		t.Fatalf("withheld cardinality must stay nil through the native bridge, got metric=%v assumed=%v",
			ei.MetricCardinality, ei.AssumedCardinality)
	}

	p := newTestParser()
	f, err := p.resultToFinding(report.Runs[0].Results[0], "rep", "org", "repo", "mg", "1.0.0", "", "", nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.MetricCardinality != nil || f.AssumedCardinality != nil {
		t.Fatalf("withheld cardinality must reach the row as nil, got metric=%v assumed=%v",
			f.MetricCardinality, f.AssumedCardinality)
	}
	if f.CostWithheld == nil || !*f.CostWithheld {
		t.Fatal("native null cost must still reach the row as CostWithheld=true")
	}
}

// JSON serialization contract: model-layer nullable fields must emit an
// explicit null (NOT drop the key) so the frontend can distinguish
// "withheld" (null) from a legacy payload that never carried the field.
func TestEconomicImpactNullSerializesAsExplicitNull(t *testing.T) {
	b, err := json.Marshal(&economicImpact{Platform: "prometheus"})
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	for _, key := range []string{"metric_cardinality", "assumed_cardinality"} {
		v, ok := m[key]
		if !ok {
			t.Fatalf("%s key must be present (explicit null), not omitted", key)
		}
		if string(v) != "null" {
			t.Fatalf("%s must serialize as null, got %s", key, v)
		}
	}
}
