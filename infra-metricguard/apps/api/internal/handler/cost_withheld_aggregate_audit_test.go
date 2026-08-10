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

// TestSQLCostCoverageProjectionCensus pins every remaining aggregate variant,
// not merely the total number of priced-only SUMs. A branch can otherwise keep
// the SUM gate while silently omitting its withheld/unknown receipts.
func TestSQLCostCoverageProjectionCensus(t *testing.T) {
	findingsBody, err := os.ReadFile("findings.go")
	if err != nil {
		t.Fatalf("read findings.go: %v", err)
	}
	adminBody, err := os.ReadFile("admin.go")
	if err != nil {
		t.Fatalf("read admin.go: %v", err)
	}

	sections := []struct {
		name        string
		body        string
		start       string
		end         string
		projections map[string]int
	}{
		{"hotspots", string(findingsBody), "func (h *FindingsHandler) Hotspots", "func (h *FindingsHandler) Overview", map[string]int{"AS cost_withheld_count": 1, "AS cost_unknown_count": 1}},
		{"timeline", string(findingsBody), "func (h *FindingsHandler) Timeline", "func (h *FindingsHandler) ByOwner", map[string]int{"AS open_cost_withheld_count": 1, "AS open_cost_unknown_count": 1}},
		{"by-owner-current-and-snapshot", string(findingsBody), "func (h *FindingsHandler) ByOwner", "func (h *FindingsHandler) ByRepository", map[string]int{"AS cost_withheld_count": 2, "AS cost_unknown_count": 2}},
		{"by-repository", string(findingsBody), "func (h *FindingsHandler) ByRepository", "func (h *FindingsHandler) ByOwnerResolved", map[string]int{"AS cost_withheld_count": 1, "AS cost_unknown_count": 1}},
		{"by-owner-resolved", string(findingsBody), "func (h *FindingsHandler) ByOwnerResolved", "const (\n\tdefaultTrendWeeks", map[string]int{"AS cost_withheld_count": 1, "AS cost_unknown_count": 1}},
		{"by-owner-trend-filtered-and-unfiltered", string(findingsBody), "func (h *FindingsHandler) ByOwnerTrend", "func buildWeekLabels", map[string]int{"AS finding_count": 2, "AS cost_withheld_count": 2, "AS cost_unknown_count": 2}},
		{"admin-global-open-and-resolved", string(adminBody), "// --- Findings ---", "// --- Coupons ---", map[string]int{"AS open_cost_withheld_count": 1, "AS open_cost_unknown_count": 1, "AS resolved_cost_withheld_count": 1, "AS resolved_cost_unknown_count": 1}},
		{"admin-per-org-open", string(adminBody), "// --- Top 5 most active orgs", "// --- Clerk user count ---", map[string]int{"AS open_findings": 1, "AS open_cost_withheld_count": 1, "AS open_cost_unknown_count": 1}},
	}

	for _, tc := range sections {
		t.Run(tc.name, func(t *testing.T) {
			section := sourceSection(t, tc.body, tc.start, tc.end)
			for projection, want := range tc.projections {
				if got := strings.Count(section, projection); got != want {
					t.Fatalf("%s projection count = %d, want %d", projection, got, want)
				}
			}
		})
	}
}

func sourceSection(t *testing.T, body, start, end string) string {
	t.Helper()
	startAt := strings.Index(body, start)
	if startAt < 0 {
		t.Fatalf("source section start not found: %q", start)
	}
	endAt := strings.Index(body[startAt+len(start):], end)
	if endAt < 0 {
		t.Fatalf("source section end not found after %q: %q", start, end)
	}
	return body[startAt : startAt+len(start)+endAt]
}
