package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// TestMonetaryMarkersAggregateEndpointsPostgres exercises the real PostgreSQL
// SELECT/Scan paths for every monetary aggregate variant. The fixture includes
// stated positive, stated zero, stale-positive withheld, and historical unknown
// rows plus status, tenant, owner, repository, and date-window siblings.
func TestMonetaryMarkersAggregateEndpointsPostgres(t *testing.T) {
	pool := b1TestPool(t)
	// Registered before the org cleanup below so it runs AFTER it (t.Cleanup
	// is LIFO). A `defer pool.Close()` runs before every t.Cleanup, so the org
	// delete used to fail silently on a closed pool, leaking an active
	// 2,000,000,000-scan license that crowds the admin top-5 on every rerun.
	t.Cleanup(pool.Close)
	t.Setenv("STRIPE_SECRET_KEY", "")
	t.Setenv("CLERK_SECRET_KEY", "")

	ctx := context.Background()
	orgA := "org_markers_a_" + uuid.NewString()[:8]
	orgB := "org_markers_b_" + uuid.NewString()[:8]
	recentA := uuid.NewString()
	emptyA := uuid.NewString()
	oldA := uuid.NewString()
	recentB := uuid.NewString()
	now := time.Now().UTC()

	var baseline struct {
		openCount, openWithheld, openUnknown             int
		resolvedCount, resolvedWithheld, resolvedUnknown int
		openCost, resolvedCost                           float64
	}
	if err := pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status = 'open'),
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'open' AND cost_withheld IS FALSE), 0),
			COUNT(*) FILTER (WHERE status = 'open' AND cost_withheld IS TRUE),
			COUNT(*) FILTER (WHERE status = 'open' AND cost_withheld IS NULL),
			COUNT(*) FILTER (WHERE status = 'resolved'),
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'resolved' AND cost_withheld IS FALSE), 0),
			COUNT(*) FILTER (WHERE status = 'resolved' AND cost_withheld IS TRUE),
			COUNT(*) FILTER (WHERE status = 'resolved' AND cost_withheld IS NULL)
		FROM findings
	`).Scan(
		&baseline.openCount, &baseline.openCost,
		&baseline.openWithheld, &baseline.openUnknown,
		&baseline.resolvedCount, &baseline.resolvedCost,
		&baseline.resolvedWithheld, &baseline.resolvedUnknown,
	); err != nil {
		t.Fatalf("read admin baseline: %v", err)
	}

	if _, err := pool.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ($1), ($2)`, orgA, orgB,
	); err != nil {
		t.Fatalf("seed orgs: %v", err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id IN ($1, $2)`, orgA, orgB); err != nil {
			t.Errorf("cleanup seeded orgs: %v", err)
		}
	})

	if _, err := pool.Exec(ctx, `
		INSERT INTO sarif_reports (id, org_id, repository, raw_report, created_at)
		VALUES
			($1, $2, 'repo-a', '{}'::jsonb, $3),
			($4, $2, 'empty-repo', '{}'::jsonb, $5),
			($6, $2, 'repo-a', '{}'::jsonb, $7),
			($8, $9, 'repo-a', '{}'::jsonb, $3)
	`, recentA, orgA, now.Add(-2*time.Hour), emptyA, now.Add(-26*time.Hour),
		oldA, now.Add(-45*24*time.Hour), recentB, orgB); err != nil {
		t.Fatalf("seed reports: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO teams (org_id, name, display_name)
		VALUES ($1, 'team-a', 'Team A'), ($1, 'team-b', 'Team B')
	`, orgA); err != nil {
		t.Fatalf("seed teams: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, scan_count)
		VALUES (digest($1, 'sha256'), $2, 'enterprise', NOW() + INTERVAL '30 days', true, 2000000000)
	`, "marker-license-"+orgA, orgA); err != nil {
		t.Fatalf("seed license: %v", err)
	}

	createdBeforeSnapshot := now.Add(-10 * 24 * time.Hour)
	resolvedRecently := now.Add(-24 * time.Hour)
	if _, err := pool.Exec(ctx, `
		INSERT INTO findings
			(report_id, org_id, rule_id, severity, repository, owner,
			 estimated_monthly_cost, cost_withheld, status, created_at, resolved_at)
		VALUES
			($1,$2,'MG-MARK-OPEN-POS','critical','repo-a','team-a',100,FALSE,'open',$3,NULL),
			($1,$2,'MG-MARK-OPEN-ZERO','high','repo-a','team-a',0,FALSE,'open',$3,NULL),
			($1,$2,'MG-MARK-OPEN-WITHHELD','high','repo-a','team-a',900,TRUE,'open',$3,NULL),
			($1,$2,'MG-MARK-OPEN-UNKNOWN','medium','repo-a','team-a',700,NULL,'open',$3,NULL),
			($1,$2,'MG-MARK-RESOLVED-POS','high','repo-a','team-a',40,FALSE,'resolved',$3,$4),
			($1,$2,'MG-MARK-RESOLVED-WITHHELD','high','repo-a','team-a',500,TRUE,'resolved',$3,$4),
			($1,$2,'MG-MARK-RESOLVED-UNKNOWN','medium','repo-a','team-a',600,NULL,'resolved',$3,$4),
			($1,$2,'MG-MARK-SUPPRESSED','high','repo-a','team-a',800,TRUE,'suppressed',$5,NULL),
			($6,$2,'MG-MARK-OLD-OPEN','high','repo-a','team-a',300,FALSE,'open',$7,NULL),
			($6,$2,'MG-MARK-OLD-RESOLVED','high','repo-a','team-a',50,FALSE,'resolved',$8,$9),
			($1,$2,'MG-MARK-OTHER-OWNER','high','repo-b','team-b',25,FALSE,'open',$3,NULL),
			($10,$11,'MG-MARK-FOREIGN-POS','high','repo-a','team-a',999,FALSE,'open',$3,NULL),
			($10,$11,'MG-MARK-FOREIGN-WITHHELD','high','repo-a','team-a',888,TRUE,'open',$3,NULL),
			($10,$11,'MG-MARK-FOREIGN-UNKNOWN','high','repo-a','team-a',777,NULL,'open',$3,NULL),
			($10,$11,'MG-MARK-FOREIGN-RESOLVED','high','repo-a','team-a',111,FALSE,'resolved',$3,$4)
	`, recentA, orgA, createdBeforeSnapshot, resolvedRecently, now.Add(-2*24*time.Hour),
		oldA, now.Add(-45*24*time.Hour), now.Add(-120*24*time.Hour), now.Add(-100*24*time.Hour),
		recentB, orgB); err != nil {
		t.Fatalf("seed findings: %v", err)
	}

	findings := NewFindingsHandler(pool, quietLogger(), nil)
	trendWeekLabels := postgresWeekLabels(t, pool, now.Add(-2*24*time.Hour), 4)

	t.Run("hotspots", func(t *testing.T) {
		var rows []model.CardinalityHotspot
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/hotspots", findings.Hotspots, &rows)
		assertJSONArrayKeySet(t, raw,
			"repository", "total_findings", "critical_count", "high_count",
			"estimated_cost", "cost_withheld_count", "cost_unknown_count", "top_cardinality")
		assertStringSet(t, hotspotRepositories(rows), "repo-a", "repo-b")
		row := hotspotByRepository(t, rows, "repo-a")
		if row.EstimatedCost != 400 || row.TotalFindings != 5 || row.CostWithheldCount != 1 || row.CostUnknownCount != 1 {
			t.Fatalf("repo-a hotspot population mismatch: %+v", row)
		}
		repoB := hotspotByRepository(t, rows, "repo-b")
		if repoB.EstimatedCost != 25 || repoB.TotalFindings != 1 || repoB.CostWithheldCount != 0 || repoB.CostUnknownCount != 0 {
			t.Fatalf("repo-b hotspot population mismatch: %+v", repoB)
		}
	})

	t.Run("timeline", func(t *testing.T) {
		var rows []model.TimelinePoint
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/timeline?days=30", findings.Timeline, &rows)
		assertJSONArrayKeySet(t, raw,
			"date", "total_cost", "open_findings", "open_cost_withheld_count",
			"open_cost_unknown_count", "resolved_findings", "suppressed_count")
		if len(rows) != 2 {
			t.Fatalf("timeline rows=%d want populated and empty in-window dates: %+v", len(rows), rows)
		}
		var row, empty *model.TimelinePoint
		for i := range rows {
			if rows[i].OpenFindings == 0 {
				empty = &rows[i]
			} else {
				row = &rows[i]
			}
		}
		if row == nil || empty == nil {
			t.Fatalf("timeline missing populated or empty bucket: %+v", rows)
		}
		if row.TotalCost != 125 || row.OpenFindings != 5 || row.OpenCostWithheldCount != 1 || row.OpenCostUnknownCount != 1 || row.ResolvedFindings != 3 || row.SuppressedCount != 1 {
			t.Fatalf("timeline exact report/status population mismatch: %+v", row)
		}
		if empty.TotalCost != 0 || empty.OpenCostWithheldCount != 0 || empty.OpenCostUnknownCount != 0 || empty.ResolvedFindings != 0 || empty.SuppressedCount != 0 {
			t.Fatalf("empty LEFT JOIN bucket must be complete zero, got %+v", empty)
		}
	})

	t.Run("by-owner-current", func(t *testing.T) {
		var rows []model.TeamSummary
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/by-owner", findings.ByOwner, &rows)
		assertJSONArrayKeySet(t, raw,
			"name", "display_name", "total_findings", "critical_count", "high_count",
			"estimated_cost", "cost_withheld_count", "cost_unknown_count", "top_repository")
		assertStringSet(t, teamNames(rows), "team-a", "team-b")
		row := teamByName(t, rows, "team-a")
		if row.EstimatedCost != 400 || row.TotalFindings != 5 || row.CostWithheldCount != 1 || row.CostUnknownCount != 1 {
			t.Fatalf("current team-a population mismatch: %+v", row)
		}
		teamB := teamByName(t, rows, "team-b")
		if teamB.EstimatedCost != 25 || teamB.TotalFindings != 1 || teamB.CostWithheldCount != 0 || teamB.CostUnknownCount != 0 {
			t.Fatalf("current team-b population mismatch: %+v", teamB)
		}
	})

	t.Run("by-owner-snapshot", func(t *testing.T) {
		at := now.Add(-5 * 24 * time.Hour).Format(time.RFC3339)
		var rows []model.TeamSummary
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/by-owner?at="+at, findings.ByOwner, &rows)
		assertJSONArrayKeySet(t, raw,
			"name", "display_name", "total_findings", "critical_count", "high_count",
			"estimated_cost", "cost_withheld_count", "cost_unknown_count", "top_repository")
		assertStringSet(t, teamNames(rows), "team-a", "team-b")
		row := teamByName(t, rows, "team-a")
		if row.EstimatedCost != 440 || row.TotalFindings != 8 || row.CostWithheldCount != 2 || row.CostUnknownCount != 2 {
			t.Fatalf("snapshot team-a population mismatch: %+v", row)
		}
		teamB := teamByName(t, rows, "team-b")
		if teamB.EstimatedCost != 25 || teamB.TotalFindings != 1 || teamB.CostWithheldCount != 0 || teamB.CostUnknownCount != 0 {
			t.Fatalf("snapshot team-b population mismatch: %+v", teamB)
		}
	})

	t.Run("by-repository", func(t *testing.T) {
		var rows []model.RepositoryCost
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/by-repository", findings.ByRepository, &rows)
		assertJSONArrayKeySet(t, raw,
			"repository", "total_cost", "cost_withheld_count", "cost_unknown_count",
			"finding_count", "critical_count", "high_count")
		assertStringSet(t, repositoryCostNames(rows), "repo-a", "repo-b")
		row := repositoryCostByName(t, rows, "repo-a")
		if row.TotalCost != 400 || row.FindingCount != 5 || row.CostWithheldCount != 1 || row.CostUnknownCount != 1 {
			t.Fatalf("repo-a cost population mismatch: %+v", row)
		}
		repoB := repositoryCostByName(t, rows, "repo-b")
		if repoB.TotalCost != 25 || repoB.FindingCount != 1 || repoB.CostWithheldCount != 0 || repoB.CostUnknownCount != 0 {
			t.Fatalf("repo-b cost population mismatch: %+v", repoB)
		}
	})

	t.Run("by-owner-resolved", func(t *testing.T) {
		var rows []model.ResolvedTeamSummary
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/by-owner/resolved", findings.ByOwnerResolved, &rows)
		assertJSONArrayKeySet(t, raw,
			"name", "display_name", "resolved_cost_per_month", "cost_withheld_count",
			"cost_unknown_count", "findings_closed", "median_days_to_fix")
		if len(rows) != 1 || rows[0].Name != "team-a" || rows[0].ResolvedCostPerMonth != 40 || rows[0].FindingsClosed != 3 || rows[0].CostWithheldCount != 1 || rows[0].CostUnknownCount != 1 {
			t.Fatalf("resolved 90-day population mismatch: %+v", rows)
		}
	})

	t.Run("by-owner-trend-filtered", func(t *testing.T) {
		var body struct {
			Series []trendSeries `json:"series"`
		}
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/by-owner/trend?weeks=4&owners=team-a", findings.ByOwnerTrend, &body)
		assertTrendJSONKeySets(t, raw)
		if len(body.Series) != 1 || body.Series[0].Owner != "team-a" {
			t.Fatalf("filtered trend owner mismatch: %+v", body.Series)
		}
		assertTrendTotals(t, body.Series[0].Points, 140, 8, 3, 2)
		assertTrendPadding(t, body.Series[0].Points, trendWeekLabels)
	})

	t.Run("by-owner-trend-unfiltered", func(t *testing.T) {
		var body struct {
			Series []trendSeries `json:"series"`
		}
		raw := invokeAggregateJSON(t, orgA, "/api/v1/findings/by-owner/trend?weeks=4", findings.ByOwnerTrend, &body)
		assertTrendJSONKeySets(t, raw)
		assertStringSet(t, trendOwners(body.Series), "team-a", "team-b")
		var teamA, teamB *trendSeries
		for i := range body.Series {
			switch body.Series[i].Owner {
			case "team-a":
				teamA = &body.Series[i]
			case "team-b":
				teamB = &body.Series[i]
			}
		}
		if teamA == nil || teamB == nil {
			t.Fatalf("unfiltered trend missing expected owner: %+v", body.Series)
		}
		assertTrendTotals(t, teamA.Points, 140, 8, 3, 2)
		assertTrendTotals(t, teamB.Points, 25, 1, 0, 0)
		assertTrendPadding(t, teamA.Points, trendWeekLabels)
		assertTrendPadding(t, teamB.Points, trendWeekLabels)
	})

	t.Run("admin-global-and-per-org", func(t *testing.T) {
		admin := NewAdminHandler(pool, quietLogger())
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/metrics", nil)
		rec := httptest.NewRecorder()
		admin.Metrics(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("admin metrics status=%d body=%s", rec.Code, rec.Body.String())
		}
		assertAdminJSONKeySets(t, rec.Body.Bytes())
		var body adminMetrics
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode admin metrics: %v body=%s", err, rec.Body.String())
		}
		if body.OpenFindings != baseline.openCount+9 || body.TotalEstimatedWasteUSD != baseline.openCost+1424 || body.OpenCostWithheldCount != baseline.openWithheld+2 || body.OpenCostUnknownCount != baseline.openUnknown+2 {
			t.Fatalf("admin global open population mismatch: %+v baseline=%+v", body, baseline)
		}
		if body.ResolvedFindings != baseline.resolvedCount+5 || body.TotalSavedUSD != baseline.resolvedCost+201 || body.ResolvedCostWithheldCount != baseline.resolvedWithheld+1 || body.ResolvedCostUnknownCount != baseline.resolvedUnknown+1 {
			t.Fatalf("admin global resolved population mismatch: %+v baseline=%+v", body, baseline)
		}
		var orgRow *topOrg
		for i := range body.TopOrgs {
			if body.TopOrgs[i].OrgID == orgA {
				orgRow = &body.TopOrgs[i]
				break
			}
		}
		if orgRow == nil {
			t.Fatalf("admin top orgs missing seeded org: %+v", body.TopOrgs)
		}
		if orgRow.TotalCost != 425 || orgRow.OpenFindings != 6 || orgRow.OpenCostWithheldCount != 1 || orgRow.OpenCostUnknownCount != 1 {
			t.Fatalf("admin per-org open population mismatch: %+v", orgRow)
		}
	})
}

func invokeAggregateJSON(t *testing.T, orgID, target string, handler http.HandlerFunc, dst any) []byte {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, target, nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, orgID))
	rec := httptest.NewRecorder()
	handler(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("%s status=%d body=%s", target, rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), dst); err != nil {
		t.Fatalf("decode %s: %v body=%s", target, err, rec.Body.String())
	}
	return append([]byte(nil), rec.Body.Bytes()...)
}

func assertJSONArrayKeySet(t *testing.T, raw []byte, want ...string) {
	t.Helper()
	var rows []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatalf("decode response rows for key-set assertion: %v body=%s", err, raw)
	}
	if len(rows) == 0 {
		t.Fatalf("key-set assertion requires fixture rows: %s", raw)
	}
	for i, row := range rows {
		assertJSONObjectKeySet(t, row, "row", i, want...)
	}
}

func assertJSONObjectKeySet(t *testing.T, object map[string]json.RawMessage, kind string, index int, want ...string) {
	t.Helper()
	if len(object) != len(want) {
		t.Fatalf("%s[%d] key count=%d want=%d keys=%v", kind, index, len(object), len(want), object)
	}
	for _, key := range want {
		if _, ok := object[key]; !ok {
			t.Fatalf("%s[%d] missing key %q keys=%v", kind, index, key, object)
		}
	}
}

func assertTrendJSONKeySets(t *testing.T, raw []byte) {
	t.Helper()
	var root map[string]json.RawMessage
	if err := json.Unmarshal(raw, &root); err != nil {
		t.Fatalf("decode trend root: %v body=%s", err, raw)
	}
	assertJSONObjectKeySet(t, root, "trend-root", 0, "series")

	var series []map[string]json.RawMessage
	if err := json.Unmarshal(root["series"], &series); err != nil {
		t.Fatalf("decode trend series: %v body=%s", err, raw)
	}
	if len(series) == 0 {
		t.Fatalf("trend fixture returned no series: %s", raw)
	}
	for i, item := range series {
		assertJSONObjectKeySet(t, item, "trend-series", i, "owner", "points")
		var points []map[string]json.RawMessage
		if err := json.Unmarshal(item["points"], &points); err != nil {
			t.Fatalf("decode trend series[%d] points: %v", i, err)
		}
		if len(points) == 0 {
			t.Fatalf("trend series[%d] returned no points", i)
		}
		for j, point := range points {
			assertJSONObjectKeySet(t, point, "trend-point", j,
				"week_start", "cost", "finding_count", "cost_withheld_count", "cost_unknown_count")
		}
	}
}

func assertAdminJSONKeySets(t *testing.T, raw []byte) {
	t.Helper()
	var root map[string]json.RawMessage
	if err := json.Unmarshal(raw, &root); err != nil {
		t.Fatalf("decode admin root: %v body=%s", err, raw)
	}
	assertJSONObjectKeySet(t, root, "admin-root", 0,
		"total_orgs", "total_scans", "top_orgs",
		"new_orgs_7d", "new_orgs_30d", "total_users",
		"tier_enterprise", "tier_credits", "tier_free_legacy", "past_due",
		"mrr_usd", "arr_usd", "mrr_source", "credit_revenue_all_time_usd",
		"credit_revenue_30d_usd", "total_credits_purchased",
		"scans_7d", "scans_30d", "active_orgs_30d", "total_findings",
		"open_findings", "resolved_findings", "critical_open",
		"total_coupon_redemptions", "credits_granted_by_coupons", "coupon_breakdown",
		"total_estimated_waste_usd", "open_cost_withheld_count", "open_cost_unknown_count",
		"total_saved_usd", "resolved_cost_withheld_count", "resolved_cost_unknown_count")

	var topOrgs []map[string]json.RawMessage
	if err := json.Unmarshal(root["top_orgs"], &topOrgs); err != nil {
		t.Fatalf("decode admin top_orgs: %v", err)
	}
	if len(topOrgs) == 0 {
		t.Fatal("admin fixture returned no top_orgs")
	}
	for i, org := range topOrgs {
		assertJSONObjectKeySet(t, org, "top-org", i,
			"org_id", "tier", "scan_count", "total_cost", "open_findings",
			"open_cost_withheld_count", "open_cost_unknown_count")
	}
}

func assertStringSet(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("set cardinality=%d want=%d got=%v want=%v", len(got), len(want), got, want)
	}
	counts := make(map[string]int, len(got))
	for _, value := range got {
		counts[value]++
	}
	for _, value := range want {
		if counts[value] != 1 {
			t.Fatalf("set member %q count=%d want=1 got=%v want=%v", value, counts[value], got, want)
		}
	}
}

func hotspotRepositories(rows []model.CardinalityHotspot) []string {
	result := make([]string, len(rows))
	for i := range rows {
		result[i] = rows[i].Repository
	}
	return result
}

func repositoryCostNames(rows []model.RepositoryCost) []string {
	result := make([]string, len(rows))
	for i := range rows {
		result[i] = rows[i].Repository
	}
	return result
}

func teamNames(rows []model.TeamSummary) []string {
	result := make([]string, len(rows))
	for i := range rows {
		result[i] = rows[i].Name
	}
	return result
}

func trendOwners(series []trendSeries) []string {
	result := make([]string, len(series))
	for i := range series {
		result[i] = series[i].Owner
	}
	return result
}

func postgresWeekLabels(t *testing.T, pool *pgxpool.Pool, latest time.Time, count int) []string {
	t.Helper()
	var latestLabel string
	if err := pool.QueryRow(context.Background(),
		`SELECT TO_CHAR(date_trunc('week', $1::timestamptz)::date, 'YYYY-MM-DD')`, latest,
	).Scan(&latestLabel); err != nil {
		t.Fatalf("derive PostgreSQL week label: %v", err)
	}
	latestWeek, err := time.Parse("2006-01-02", latestLabel)
	if err != nil {
		t.Fatalf("parse PostgreSQL week label %q: %v", latestLabel, err)
	}
	labels := make([]string, count)
	for i := range labels {
		labels[i] = latestWeek.AddDate(0, 0, -7*(count-1-i)).Format("2006-01-02")
	}
	return labels
}

func assertTrendPadding(t *testing.T, points []trendPoint, wantLabels []string) {
	t.Helper()
	if len(points) != 4 || len(wantLabels) != 4 {
		t.Fatalf("trend must contain exactly 4 points: points=%+v labels=%v", points, wantLabels)
	}
	padded := 0
	var previous time.Time
	for i, point := range points {
		if point.WeekStart != wantLabels[i] {
			t.Fatalf("trend point[%d] week_start=%q want=%q points=%+v", i, point.WeekStart, wantLabels[i], points)
		}
		parsed, err := time.Parse("2006-01-02", point.WeekStart)
		if err != nil {
			t.Fatalf("parse trend point[%d] week_start=%q: %v", i, point.WeekStart, err)
		}
		if i > 0 && parsed.Sub(previous) != 7*24*time.Hour {
			t.Fatalf("trend labels are not consecutive weeks: %v", wantLabels)
		}
		previous = parsed
		if point.FindingCount == 0 {
			padded++
			if point.Cost != 0 || point.CostWithheldCount != 0 || point.CostUnknownCount != 0 {
				t.Fatalf("padded trend point must be complete zero: %+v", point)
			}
		}
	}
	if padded == 0 {
		t.Fatalf("trend fixture did not exercise a padded complete-zero point: %+v", points)
	}
}

func hotspotByRepository(t *testing.T, rows []model.CardinalityHotspot, repository string) model.CardinalityHotspot {
	t.Helper()
	for _, row := range rows {
		if row.Repository == repository {
			return row
		}
	}
	t.Fatalf("hotspot repository %q missing: %+v", repository, rows)
	return model.CardinalityHotspot{}
}

func repositoryCostByName(t *testing.T, rows []model.RepositoryCost, repository string) model.RepositoryCost {
	t.Helper()
	for _, row := range rows {
		if row.Repository == repository {
			return row
		}
	}
	t.Fatalf("repository cost %q missing: %+v", repository, rows)
	return model.RepositoryCost{}
}

func teamByName(t *testing.T, rows []model.TeamSummary, name string) model.TeamSummary {
	t.Helper()
	for _, row := range rows {
		if row.Name == name {
			return row
		}
	}
	t.Fatalf("team %q missing: %+v", name, rows)
	return model.TeamSummary{}
}

func assertTrendTotals(t *testing.T, points []trendPoint, wantCost float64, wantFindings, wantWithheld, wantUnknown int) {
	t.Helper()
	var cost float64
	var findings, withheld, unknown int
	for _, point := range points {
		cost += point.Cost
		findings += point.FindingCount
		withheld += point.CostWithheldCount
		unknown += point.CostUnknownCount
		if point.FindingCount == 0 && (point.Cost != 0 || point.CostWithheldCount != 0 || point.CostUnknownCount != 0) {
			t.Fatalf("padded trend week is not a complete empty zero: %+v", point)
		}
	}
	if cost != wantCost || findings != wantFindings || withheld != wantWithheld || unknown != wantUnknown {
		t.Fatalf("trend totals=(%v,%d,%d,%d), want=(%v,%d,%d,%d): %+v",
			cost, findings, withheld, unknown, wantCost, wantFindings, wantWithheld, wantUnknown, points)
	}
}
