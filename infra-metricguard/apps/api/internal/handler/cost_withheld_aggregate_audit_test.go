package handler

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// TestSQLCostAggregatesExcludeWithheldAndUnknown is the executable census for
// the SAAS-COSTREAD aggregate audit. Any new read query that introduces a cost
// SUM must add an equally explicit cost_withheld IS FALSE predicate; TRUE is
// deliberately withheld and SQL NULL is migration-047 historical unknown.
func TestSQLCostAggregatesExcludeWithheldAndUnknown(t *testing.T) {
	var source strings.Builder
	for _, name := range []string{"findings.go", "admin.go"} {
		body, err := os.ReadFile(name)
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		source.Write(body)
	}

	costSums := regexp.MustCompile(`SUM\((?:f\.|f2\.)?estimated_monthly_cost\)`).FindAllString(source.String(), -1)
	pricedOnly := strings.Count(source.String(), "cost_withheld IS FALSE")
	if len(costSums) != 16 {
		t.Fatalf("aggregate census drifted: got %d cost SUMs, audited baseline is 16", len(costSums))
	}
	if pricedOnly != len(costSums) {
		t.Fatalf("aggregate honesty mismatch: %d cost SUMs but %d priced-only predicates",
			len(costSums), pricedOnly)
	}

	cardinalityMax := strings.Count(source.String(), "MAX(metric_cardinality)")
	knownCardinalityOnly := strings.Count(source.String(), "metric_cardinality IS NOT NULL")
	if cardinalityMax != 1 || knownCardinalityOnly != cardinalityMax {
		t.Fatalf("cardinality aggregate census mismatch: MAX=%d non-null filters=%d",
			cardinalityMax, knownCardinalityOnly)
	}
}
