package parser

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// TestParseGolden_CostCoverageCounters pins the ingest-time cost-coverage
// accounting: ParseResult.TotalCost sums only STATED estimates, and the
// withheld/unknown counters carry the rest so alert surfaces (Slack/Jira)
// can disclose partiality instead of presenting the sum as complete.
// Fixture: one stated ($1200), one producer-withheld (economic_impact
// present, estimated_monthly_cost null), one legacy row with no
// economic_impact block at all.
func TestParseGolden_CostCoverageCounters(t *testing.T) {
	pool := goldenTestPool(t)
	defer pool.Close()
	org := "org_pg_ccov_" + uuid.NewString()[:8]
	repo := "metricguard/cost-coverage"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	p := newGoldenParser(pool)
	result, err := p.Parse(context.Background(), reportID, org, repo, "", loadFixture(t, "cost_coverage.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 3 {
		t.Fatalf("FindingsInserted = %d, want 3", result.FindingsInserted)
	}
	if result.TotalCost != 1200.0 {
		t.Fatalf("TotalCost = %v, want 1200.0 (stated row only; withheld/legacy store 0)", result.TotalCost)
	}
	if result.CostWithheldCount != 1 {
		t.Fatalf("CostWithheldCount = %d, want 1 (null estimated_monthly_cost)", result.CostWithheldCount)
	}
	if result.CostUnknownCount != 1 {
		t.Fatalf("CostUnknownCount = %d, want 1 (no economic_impact block)", result.CostUnknownCount)
	}
}
