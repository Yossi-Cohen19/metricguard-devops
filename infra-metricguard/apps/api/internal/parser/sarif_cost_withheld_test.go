package parser

import "testing"

// The CLI emits `estimated_monthly_cost: null` when it deliberately WITHHELD
// the economic estimate.
//
// The defect was SILENT, not loud: decoding `null` into a bare float64 is a
// documented encoding/json no-op (err == nil, field keeps its zero value), so
// a withheld estimate arrived as a confident 0.00 with nothing anywhere to
// signal it — byte-identical in the database to a finding the engine
// genuinely priced at zero dollars. Nothing errored; the meaning was just
// lost. (An earlier note in this lane claimed an UnmarshalTypeError; that was
// wrong and is corrected here.)
//
// These pins hold both halves: null must decode cleanly, and the resulting
// row must stay distinguishable from a genuine $0 via CostWithheld.

func TestNullCostDecodesAndMarksWithheld(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{
				// EstimatedMonthlyCost left nil == JSON null on the wire.
				MetricCardinality: i64(5000),
				Platform:          "prometheus",
				RiskDescription:   "withheld",
			},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("null cost must not fail parsing: %v", err)
	}
	if f.EstimatedMonthlyCost != 0 {
		t.Fatalf("withheld cost must store 0 (column is NOT NULL), got %v", f.EstimatedMonthlyCost)
	}
	if f.CostWithheld == nil || !*f.CostWithheld {
		t.Fatal("withheld cost must set CostWithheld=true, else it is indistinguishable from a genuine $0")
	}
}

func TestGenuineZeroCostIsNotMarkedWithheld(t *testing.T) {
	p := newTestParser()
	zero := 0.0
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{
				EstimatedMonthlyCost: &zero,
				MetricCardinality:    i64(5000),
			},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.EstimatedMonthlyCost != 0 {
		t.Fatalf("expected 0, got %v", f.EstimatedMonthlyCost)
	}
	if f.CostWithheld == nil || *f.CostWithheld {
		t.Fatalf("an explicit 0.0 must state CostWithheld=false, got %v", f.CostWithheld)
	}
}

func TestPricedCostRoundTrips(t *testing.T) {
	p := newTestParser()
	cost := 1847.5
	price := 0.0065
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{
				EstimatedMonthlyCost: &cost,
				UnitPriceUSD:         &price,
				MetricCardinality:    i64(5000),
			},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.EstimatedMonthlyCost != cost {
		t.Fatalf("expected %v, got %v", cost, f.EstimatedMonthlyCost)
	}
	if f.ImpactUnitPriceUSD != price {
		t.Fatalf("expected unit price %v, got %v", price, f.ImpactUnitPriceUSD)
	}
	if f.CostWithheld == nil || *f.CostWithheld {
		t.Fatalf("a priced finding must state CostWithheld=false, got %v", f.CostWithheld)
	}
}

func TestNullUnitPriceDecodes(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{
			EconomicImpact: &economicImpact{MetricCardinality: i64(5000)},
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("null unit_price_usd must not fail parsing: %v", err)
	}
	if f.ImpactUnitPriceUSD != 0 {
		t.Fatalf("nil unit price must leave 0, got %v", f.ImpactUnitPriceUSD)
	}
}

// Full-wire pin: a real SARIF payload carrying `"estimated_monthly_cost": null`
// (exactly what the exporter now writes) must decode end to end.
func TestNativeReportWithNullCostDecodes(t *testing.T) {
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
	      "estimated_series_increase": 5000,
	      "assumed_cardinality": 5000,
	      "platform": "prometheus",
	      "unit_price_usd": null,
	      "pricing_model": "per_series",
	      "risk_description": "Economic estimate withheld."
	    }
	  }]
	}`)

	report, err := decodeReport(raw)
	if err != nil {
		t.Fatalf("null cost in native JSON must decode, got: %v", err)
	}
	results := report.Runs[0].Results
	if len(results) != 1 {
		t.Fatalf("expected 1 result, got %d", len(results))
	}
	ei := results[0].Properties.MetricGuard.EconomicImpact
	if ei == nil {
		t.Fatal("economic_impact block dropped")
	}
	if ei.EstimatedMonthlyCost != nil {
		t.Fatalf("withheld cost must stay nil through the native bridge, got %v", *ei.EstimatedMonthlyCost)
	}

	p := newTestParser()
	f, err := p.resultToFinding(results[0], "rep", "org", "repo", "mg", "1.0.0", "", "", nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.CostWithheld == nil || !*f.CostWithheld {
		t.Fatal("native null cost must reach the row as CostWithheld=true")
	}
}

func TestAbsentEconomicImpactLeavesCostWithheldUnknown(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if f.CostWithheld != nil {
		t.Fatalf("absent economic impact must remain unknown, got %v", *f.CostWithheld)
	}
}
