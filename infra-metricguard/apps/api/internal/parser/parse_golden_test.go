package parser

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// Golden-fixture integration tests for SARIFParser.Parse. These exercise
// end-to-end code paths that the in-process unit tests in sarif_test.go
// cannot reach because Parse begins a transaction and inserts rows.
//
// Gated on MG_TEST_DB_DSN to keep CI bypassing them; mirrors the
// b1TestPool pattern under internal/handler/. Run via:
//   make local-up
//   MG_TEST_DB_DSN=postgres://… go test ./internal/parser -run TestParseGolden -v
//
// Audit batch rank=50 (R934-followup infra-metricguard audit, MEDIUM).

func goldenTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping parser golden-fixture integration test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Skipf("cannot connect to MG_TEST_DB_DSN: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("cannot ping MG_TEST_DB_DSN: %v", err)
	}
	// Close through t.Cleanup, registered before any caller's cleanup, so it
	// runs LAST. A `defer pool.Close()` in the test body runs BEFORE every
	// t.Cleanup, which made each org-deleting cleanup fail silently on a
	// closed pool and leak its rows into the shared database.
	t.Cleanup(pool.Close)
	return pool
}

// seedGoldenRun creates a sarif_reports row + org so the FK from findings
// has somewhere to point. Returns a cleanup that wipes the row's findings
// + the report itself.
func seedGoldenRun(t *testing.T, pool *pgxpool.Pool, org, repo string) (reportID string, cleanup func()) {
	t.Helper()
	ctx := context.Background()
	reportID = uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org,
	); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report)
		 VALUES ($1, $2, $3, '{}'::jsonb)`,
		reportID, org, repo,
	); err != nil {
		t.Fatalf("seed sarif_reports: %v", err)
	}
	return reportID, func() {
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE report_id = $1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM policy_results WHERE report_id = $1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, reportID)
	}
}

func loadFixture(t *testing.T, name string) []byte {
	t.Helper()
	path := filepath.Join("testdata", "golden", name)
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read fixture %s: %v", path, err)
	}
	return raw
}

func newGoldenParser(pool *pgxpool.Pool) *SARIFParser {
	return NewSARIFParser(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

// TestParseGolden_Minimal proves the smallest valid SARIF doc round-trips
// through Parse: one finding, ParseResult.FindingsInserted == 1, the
// expected critical severity bucket counts up, the DB has the row.
func TestParseGolden_Minimal(t *testing.T) {
	pool := goldenTestPool(t)
	org := "org_pg_min_" + uuid.NewString()[:8]
	repo := "metricguard/minimal"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	p := newGoldenParser(pool)
	result, err := p.Parse(context.Background(), reportID, org, repo, "", loadFixture(t, "minimal.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 1 {
		t.Fatalf("FindingsInserted = %d, want 1", result.FindingsInserted)
	}
	if result.CriticalCount != 1 {
		t.Fatalf("CriticalCount = %d, want 1", result.CriticalCount)
	}
	if result.ParseState != model.ReportParseStateFindings {
		t.Fatalf("ParseState = %q, want findings", result.ParseState)
	}

	// Verify the row landed with the expected fingerprint.
	var count int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM findings WHERE report_id = $1 AND fingerprint = $2`,
		reportID, "fp_minimal_one",
	).Scan(&count); err != nil {
		t.Fatalf("select: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected 1 finding row with fp_minimal_one, got %d", count)
	}
	var parseState string
	if err := pool.QueryRow(context.Background(),
		`SELECT parse_state FROM sarif_reports WHERE id = $1`, reportID,
	).Scan(&parseState); err != nil {
		t.Fatalf("select parse_state: %v", err)
	}
	if parseState != string(model.ReportParseStateFindings) {
		t.Fatalf("stored parse_state = %q, want findings", parseState)
	}
}

func TestParseGolden_MixedMalformedNeedsAttention(t *testing.T) {
	pool := goldenTestPool(t)
	org := "org_pg_mixed_" + uuid.NewString()[:8]
	repo := "metricguard/mixed-malformed"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	result, err := newGoldenParser(pool).Parse(
		context.Background(), reportID, org, repo, "", loadFixture(t, "mixed_malformed.sarif.json"),
	)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 1 || result.SkippedResults != 1 {
		t.Fatalf("FindingsInserted=%d SkippedResults=%d, want 1 and 1",
			result.FindingsInserted, result.SkippedResults)
	}
	if result.ParseState != model.ReportParseStateNeedsAttention {
		t.Fatalf("ParseState=%q, want needs_attention", result.ParseState)
	}

	var findingCount int
	var parseState string
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(f.id), r.parse_state
		 FROM sarif_reports r
		 LEFT JOIN findings f ON f.report_id = r.id AND f.org_id = r.org_id
		 WHERE r.id = $1
		 GROUP BY r.parse_state`, reportID,
	).Scan(&findingCount, &parseState); err != nil {
		t.Fatalf("read mixed parse result: %v", err)
	}
	if findingCount != 1 || parseState != string(model.ReportParseStateNeedsAttention) {
		t.Fatalf("stored count=%d state=%q, want 1 and needs_attention", findingCount, parseState)
	}
}

func TestParseGolden_AllMalformedNeedsAttention(t *testing.T) {
	pool := goldenTestPool(t)
	org := "org_pg_malformed_" + uuid.NewString()[:8]
	repo := "metricguard/all-malformed"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	raw := []byte(`{"runs":[{"tool":{"driver":{"name":"MetricGuard"}},"results":[{"message":{"text":"missing rule identifier"}}]}]}`)
	result, err := newGoldenParser(pool).Parse(context.Background(), reportID, org, repo, "", raw)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 0 || result.SkippedResults != 1 {
		t.Fatalf("FindingsInserted=%d SkippedResults=%d, want 0 and 1",
			result.FindingsInserted, result.SkippedResults)
	}
	if result.ParseState != model.ReportParseStateNeedsAttention {
		t.Fatalf("ParseState=%q, want needs_attention", result.ParseState)
	}

	var findingCount int
	var parseState string
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(f.id), r.parse_state
		 FROM sarif_reports r
		 LEFT JOIN findings f ON f.report_id = r.id AND f.org_id = r.org_id
		 WHERE r.id = $1
		 GROUP BY r.parse_state`, reportID,
	).Scan(&findingCount, &parseState); err != nil {
		t.Fatalf("read malformed parse result: %v", err)
	}
	if findingCount != 0 || parseState != string(model.ReportParseStateNeedsAttention) {
		t.Fatalf("stored count=%d state=%q, want 0 and needs_attention", findingCount, parseState)
	}
}

// TestParseGolden_PolicyResults proves parseRunProperties writes a
// policy_results row from properties.metricguard.policy_result and
// ParseResult.PolicyPassed reflects the fixture's passed=false.
func TestParseGolden_PolicyResults(t *testing.T) {
	pool := goldenTestPool(t)
	org := "org_pg_pol_" + uuid.NewString()[:8]
	repo := "metricguard/policy"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	p := newGoldenParser(pool)
	result, err := p.Parse(context.Background(), reportID, org, repo, "", loadFixture(t, "policy_results.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 1 {
		t.Fatalf("FindingsInserted = %d, want 1", result.FindingsInserted)
	}
	if result.PolicyPassed == nil {
		t.Fatalf("PolicyPassed must not be nil when policy_result is present in the SARIF run")
	}
	if *result.PolicyPassed {
		t.Fatalf("PolicyPassed = true, want false (fixture sets passed=false)")
	}

	// Confirm the policy_results row landed with passed=false.
	var passed bool
	if err := pool.QueryRow(context.Background(),
		`SELECT passed FROM policy_results WHERE report_id = $1`, reportID,
	).Scan(&passed); err != nil {
		t.Fatalf("select policy_results: %v", err)
	}
	if passed {
		t.Fatalf("policy_results.passed = true, want false")
	}
}

// TestParseGolden_Baselined proves loadBaseline + the per-finding
// fingerprint check suppress the matching row and leave the non-matching
// row open. Suppressed count and FindingsInserted should reflect that.
func TestParseGolden_Baselined(t *testing.T) {
	pool := goldenTestPool(t)
	ctx := context.Background()

	org := "org_pg_base_" + uuid.NewString()[:8]
	repo := "metricguard/baselined"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM baselines WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	// Seed a baseline that matches the first fingerprint in the fixture but
	// NOT the second. Insert the fingerprints array directly.
	if _, err := pool.Exec(ctx,
		`INSERT INTO baselines (org_id, repository, fingerprints)
		 VALUES ($1, $2, $3)`,
		org, repo, []string{"fp_baselined_match"},
	); err != nil {
		t.Fatalf("seed baseline: %v", err)
	}

	p := newGoldenParser(pool)
	result, err := p.Parse(ctx, reportID, org, repo, "", loadFixture(t, "baselined.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 2 {
		t.Fatalf("FindingsInserted = %d, want 2 (both rows insert; one is suppressed)", result.FindingsInserted)
	}
	if result.Suppressed != 1 {
		t.Fatalf("Suppressed = %d, want 1 (only fp_baselined_match)", result.Suppressed)
	}

	// Verify the matched row is status=suppressed and the other stays open.
	rows, err := pool.Query(ctx,
		`SELECT fingerprint, status FROM findings WHERE report_id = $1 ORDER BY fingerprint`, reportID,
	)
	if err != nil {
		t.Fatalf("select: %v", err)
	}
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var fp, status string
		if err := rows.Scan(&fp, &status); err != nil {
			t.Fatalf("scan: %v", err)
		}
		got[fp] = status
	}
	if got["fp_baselined_match"] != "suppressed" {
		t.Errorf("fp_baselined_match status = %q, want suppressed", got["fp_baselined_match"])
	}
	if got["fp_baselined_nomatch"] != "open" {
		t.Errorf("fp_baselined_nomatch status = %q, want open", got["fp_baselined_nomatch"])
	}
}

// TestParseGolden_MultiEngine proves the run-level engine_commit fallback:
// a result with its own engine_commit keeps it; a result that omits
// engine_commit inherits the run-level value.
func TestParseGolden_MultiEngine(t *testing.T) {
	pool := goldenTestPool(t)
	org := "org_pg_eng_" + uuid.NewString()[:8]
	repo := "metricguard/engine"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id = $1`, org)
	})

	p := newGoldenParser(pool)
	result, err := p.Parse(context.Background(), reportID, org, repo, "", loadFixture(t, "multi_engine.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 2 {
		t.Fatalf("FindingsInserted = %d, want 2", result.FindingsInserted)
	}

	rows, err := pool.Query(context.Background(),
		`SELECT fingerprint, engine_commit FROM findings WHERE report_id = $1 ORDER BY fingerprint`, reportID,
	)
	if err != nil {
		t.Fatalf("select: %v", err)
	}
	defer rows.Close()
	got := map[string]string{}
	for rows.Next() {
		var fp, commit string
		if err := rows.Scan(&fp, &commit); err != nil {
			t.Fatalf("scan: %v", err)
		}
		got[fp] = commit
	}
	// Result-level commit wins for the explicit one.
	if got["fp_multi_result_commit"] != "result_level_specific" {
		t.Errorf("result-level engine_commit lost the precedence battle: got %q want result_level_specific", got["fp_multi_result_commit"])
	}
	// Run-level commit fills in for the one that omits it.
	if got["fp_multi_run_fallback"] != "run_level_fallback_commit" {
		t.Errorf("run-level engine_commit fallback did not apply: got %q want run_level_fallback_commit", got["fp_multi_run_fallback"])
	}
}

// ---------------------------------------------------------------------------
// R7-015 — per-occurrence, branch-scoped baselines (DB-backed).
// ---------------------------------------------------------------------------

type goldenBaselineSeed struct {
	branch       string
	fingerprints []string
	occurrences  []model.BaselineOccurrence // nil → legacy (occurrence_keys NULL)
	createdAt    time.Time
}

// seedGoldenBaseline stores a baseline row the way the occurrence-aware
// writer does: occurrence_keys_created_at equals created_at when the row has
// occurrence keys, NULL otherwise.
func seedGoldenBaseline(t *testing.T, pool *pgxpool.Pool, org, repo string, b goldenBaselineSeed) {
	t.Helper()
	var occ, occCreatedAt any
	if b.occurrences != nil {
		occ = b.occurrences
		occCreatedAt = b.createdAt
	}
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO baselines (org_id, repository, branch, fingerprints, occurrence_keys,
		                        occurrence_keys_created_at, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		org, repo, b.branch, b.fingerprints, occ, occCreatedAt, b.createdAt,
	); err != nil {
		t.Fatalf("seed baseline %s: %v", b.branch, err)
	}
}

// goldenFindingStates returns occurrence_key -> (status, suppression_reason)
// for one report.
func goldenFindingStates(t *testing.T, pool *pgxpool.Pool, reportID string) map[string][2]string {
	t.Helper()
	rows, err := pool.Query(context.Background(),
		`SELECT COALESCE(occurrence_key, ''), status, COALESCE(suppression_reason, '')
		 FROM findings WHERE report_id = $1`, reportID,
	)
	if err != nil {
		t.Fatalf("select findings: %v", err)
	}
	defer rows.Close()
	got := map[string][2]string{}
	for rows.Next() {
		var key, status, reason string
		if err := rows.Scan(&key, &status, &reason); err != nil {
			t.Fatalf("scan: %v", err)
		}
		got[key] = [2]string{status, reason}
	}
	return got
}

func goldenOrg(t *testing.T, pool *pgxpool.Pool, prefix string) string {
	t.Helper()
	org := prefix + uuid.NewString()[:8]
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org,
	); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	t.Cleanup(func() {
		ctx := context.Background()
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM baselines WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
	return org
}

func TestParseGolden_OccurrenceBaselineSuppressesOnlyBaselinedSink(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_occ_")
	repo := "metricguard/occurrence"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch:       "main",
		fingerprints: []string{"fp_occ_shared"},
		occurrences:  []model.BaselineOccurrence{{Fingerprint: "fp_occ_shared", OccurrenceKey: "occ_a"}},
		createdAt:    time.Now().UTC(),
	})

	result, err := newGoldenParser(pool).Parse(context.Background(), reportID, org, repo, "main",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.FindingsInserted != 3 || result.Suppressed != 1 || result.BaselineSuppressed != 1 ||
		result.BaselineLegacyFingerprintMatches != 0 {
		t.Fatalf("inserted=%d suppressed=%d baseline_suppressed=%d legacy=%d; want 3/1/1/0",
			result.FindingsInserted, result.Suppressed, result.BaselineSuppressed, result.BaselineLegacyFingerprintMatches)
	}
	if result.BaselineBranch != "main" || result.BaselineSource != BaselineSourceUploadBranch ||
		result.BaselineMatching != BaselineMatchingOccurrence {
		t.Fatalf("baseline disclosure = %q/%q/%q; want main/upload_branch/occurrence",
			result.BaselineBranch, result.BaselineSource, result.BaselineMatching)
	}
	got := goldenFindingStates(t, pool, reportID)
	if got["occ_a"] != [2]string{"suppressed", "baseline match"} {
		t.Fatalf("occ_a = %v; want suppressed / baseline match", got["occ_a"])
	}
	if got["occ_b"][0] != "open" || got["occ_c"][0] != "open" {
		t.Fatalf("occ_b=%v occ_c=%v; want both open (occ_b shares the fingerprint but was never baselined)",
			got["occ_b"], got["occ_c"])
	}
	if len(got) != 3 {
		t.Fatalf("persisted occurrence keys = %v; want occ_a, occ_b, occ_c", got)
	}
}

func TestParseGolden_LegacyBaselineMatchesDisclosed(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_legacy_")
	repo := "metricguard/legacy"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch: "main", fingerprints: []string{"fp_occ_shared"}, createdAt: time.Now().UTC(),
	})

	// The upload names no branch: the default branch's baseline applies and
	// is reported as a default-branch fallback.
	result, err := newGoldenParser(pool).Parse(context.Background(), reportID, org, repo, "",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.Suppressed != 2 || result.BaselineLegacyFingerprintMatches != 2 ||
		result.BaselineMatching != BaselineMatchingLegacyFingerprint ||
		result.BaselineSource != BaselineSourceDefaultBranch || result.BaselineBranch != "main" {
		t.Fatalf("suppressed=%d legacy=%d matching=%q source=%q branch=%q; want 2/2/legacy_fingerprint/default_branch/main",
			result.Suppressed, result.BaselineLegacyFingerprintMatches, result.BaselineMatching,
			result.BaselineSource, result.BaselineBranch)
	}
	got := goldenFindingStates(t, pool, reportID)
	for _, key := range []string{"occ_a", "occ_b"} {
		if got[key] != [2]string{"suppressed", "baseline match (legacy fingerprint)"} {
			t.Fatalf("%s = %v; want suppressed / baseline match (legacy fingerprint)", key, got[key])
		}
	}
}

// A baseline stored for another branch is never applied: the upload's own
// branch wins, else the default branch's baseline (reported as such), else
// none — never the newest row of an arbitrary branch.
func TestParseGolden_BaselineIsBranchScoped(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_branch_")
	repo := "metricguard/branch"
	now := time.Now().UTC()
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch: "main", fingerprints: []string{"fp_occ_other"}, createdAt: now.Add(-time.Hour),
	})
	// Newer than main's: the pre-fix query (newest row of any branch) picks it.
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch: "release", fingerprints: []string{"fp_occ_shared"}, createdAt: now,
	})
	p := newGoldenParser(pool)

	featureReport, cleanupFeature := seedGoldenRun(t, pool, org, repo)
	defer cleanupFeature()
	feature, err := p.Parse(context.Background(), featureReport, org, repo, "feature/x",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse feature/x: %v", err)
	}
	if feature.BaselineBranch != "main" || feature.BaselineSource != BaselineSourceDefaultBranch || feature.Suppressed != 1 {
		t.Fatalf("feature/x upload: baseline %q/%q suppressed=%d; want main/default_branch/1 (release baseline must not apply)",
			feature.BaselineBranch, feature.BaselineSource, feature.Suppressed)
	}
	got := goldenFindingStates(t, pool, featureReport)
	if got["occ_c"][0] != "suppressed" || got["occ_a"][0] != "open" || got["occ_b"][0] != "open" {
		t.Fatalf("feature/x rows = %v; want only occ_c (main's fp_occ_other) suppressed", got)
	}

	releaseReport, cleanupRelease := seedGoldenRun(t, pool, org, repo)
	defer cleanupRelease()
	release, err := p.Parse(context.Background(), releaseReport, org, repo, "release",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse release: %v", err)
	}
	if release.BaselineBranch != "release" || release.BaselineSource != BaselineSourceUploadBranch || release.Suppressed != 2 {
		t.Fatalf("release upload: baseline %q/%q suppressed=%d; want release/upload_branch/2",
			release.BaselineBranch, release.BaselineSource, release.Suppressed)
	}
}

func TestParseGolden_NoDefaultBranchBaselineAppliesNothing(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_nodefault_")
	repo := "metricguard/nodefault"
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch: "release", fingerprints: []string{"fp_occ_shared", "fp_occ_other"}, createdAt: time.Now().UTC(),
	})
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	result, err := newGoldenParser(pool).Parse(context.Background(), reportID, org, repo, "feature/x",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if result.Suppressed != 0 || result.BaselineSource != "" || result.BaselineBranch != "" {
		t.Fatalf("suppressed=%d source=%q branch=%q; want 0 and no baseline (only another branch has one)",
			result.Suppressed, result.BaselineSource, result.BaselineBranch)
	}
}

// oldWriterUpsert runs the baseline upsert of the API image that predates
// migration 051 (d372eda5f handler/baseline.go), verbatim: it moves
// fingerprints and created_at but never touches the occurrence columns. That
// image still serves during a rolling deploy and again after a rollback.
func oldWriterUpsert(t *testing.T, pool *pgxpool.Pool, org, repo, branch string, fingerprints []string) {
	t.Helper()
	fpJSON, err := json.Marshal(fingerprints)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if _, err := pool.Exec(context.Background(), `
		INSERT INTO baselines (org_id, repository, branch, fingerprints)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (org_id, repository, branch) DO UPDATE
		   SET fingerprints = EXCLUDED.fingerprints,
		       created_at   = NOW()`, org, repo, branch, fpJSON); err != nil {
		t.Fatalf("old-writer upsert: %v", err)
	}
}

// Reviewer reproduction (R7-015 conditions C1): an occurrence baseline, then
// an old-image fingerprints-only re-baseline. The latest upload names only
// fp_occ_other, so sink C must be suppressed and sink A (whose key the latest
// upload no longer names) must not be — the stale keys are ignored and the
// row is matched, and disclosed, as a legacy fingerprint baseline.
func TestParseGolden_OldWriterUpsertInvalidatesOccurrenceKeys(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_roll_")
	repo := "metricguard/occurrence"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch:       "main",
		fingerprints: []string{"fp_occ_shared"},
		occurrences:  []model.BaselineOccurrence{{Fingerprint: "fp_occ_shared", OccurrenceKey: "occ_a"}},
		createdAt:    time.Now().UTC().Add(-time.Hour),
	})
	oldWriterUpsert(t, pool, org, repo, "main", []string{"fp_occ_other"})

	result, err := newGoldenParser(pool).Parse(context.Background(), reportID, org, repo, "main",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	got := goldenFindingStates(t, pool, reportID)
	if got["occ_a"][0] == "suppressed" {
		t.Errorf("STALE KEY USED: occ_a suppressed by an occurrence key the latest baseline no longer names")
	}
	if got["occ_c"] != [2]string{"suppressed", "baseline match (legacy fingerprint)"} {
		t.Errorf("LATEST BASELINE IGNORED: occ_c = %v; want suppressed / baseline match (legacy fingerprint)", got["occ_c"])
	}
	if !result.BaselineOccurrenceKeysStale || result.BaselineMatching != BaselineMatchingLegacyFingerprint ||
		result.BaselineLegacyFingerprintMatches != 1 {
		t.Errorf("stale=%v matching=%q legacy=%d; want true / legacy_fingerprint / 1",
			result.BaselineOccurrenceKeysStale, result.BaselineMatching, result.BaselineLegacyFingerprintMatches)
	}
}

// The same old writer re-uploading the SAME fingerprint set still moves
// created_at, so the keys are stale even though the fingerprint list did not
// change; the latest upload's contract (fingerprint membership) applies.
func TestParseGolden_OldWriterSameFingerprintsStillStale(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_roll_same_")
	repo := "metricguard/occurrence"
	reportID, cleanup := seedGoldenRun(t, pool, org, repo)
	defer cleanup()
	seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
		branch:       "main",
		fingerprints: []string{"fp_occ_shared"},
		occurrences:  []model.BaselineOccurrence{{Fingerprint: "fp_occ_shared", OccurrenceKey: "occ_a"}},
		createdAt:    time.Now().UTC().Add(-time.Hour),
	})
	oldWriterUpsert(t, pool, org, repo, "main", []string{"fp_occ_shared"})

	result, err := newGoldenParser(pool).Parse(context.Background(), reportID, org, repo, "main",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if !result.BaselineOccurrenceKeysStale || result.BaselineLegacyFingerprintMatches != 2 {
		t.Fatalf("stale=%v legacy=%d; want true / 2 (both fp_occ_shared sinks, disclosed as legacy)",
			result.BaselineOccurrenceKeysStale, result.BaselineLegacyFingerprintMatches)
	}
}

// R7-015 conditions C2: a clean miss reports which branches do have a
// baseline (the lookup never borrows another branch's row).
func TestParseGolden_MissListsStoredBaselineBranches(t *testing.T) {
	pool := goldenTestPool(t)
	org := goldenOrg(t, pool, "org_pg_miss_")
	repo := "metricguard/miss"
	now := time.Now().UTC()
	for _, b := range []string{"master", "develop"} {
		seedGoldenBaseline(t, pool, org, repo, goldenBaselineSeed{
			branch: b, fingerprints: []string{"fp_occ_shared"}, createdAt: now,
		})
	}
	p := newGoldenParser(pool)
	for _, upload := range []string{"feature/x", ""} {
		reportID, cleanup := seedGoldenRun(t, pool, org, repo)
		result, err := p.Parse(context.Background(), reportID, org, repo, upload,
			loadFixture(t, "occurrence_baseline.sarif.json"))
		cleanup()
		if err != nil {
			t.Fatalf("Parse %q: %v", upload, err)
		}
		wantLookup := upload
		if wantLookup == "" {
			wantLookup = model.DefaultBaselineBranch
		}
		if !result.BaselineMissed || result.BaselineLookupBranch != wantLookup || result.Suppressed != 0 ||
			result.BaselineBranchesStoredTotal != 2 || len(result.BaselineBranchesStored) != 2 ||
			result.BaselineBranchesStored[0] != "develop" || result.BaselineBranchesStored[1] != "master" {
			t.Fatalf("upload %q: missed=%v lookup=%q suppressed=%d stored=%v total=%d; want true/%q/0/[develop master]/2",
				upload, result.BaselineMissed, result.BaselineLookupBranch, result.Suppressed,
				result.BaselineBranchesStored, result.BaselineBranchesStoredTotal, wantLookup)
		}
	}

	emptyOrg := goldenOrg(t, pool, "org_pg_miss_none_")
	reportID, cleanup := seedGoldenRun(t, pool, emptyOrg, repo)
	defer cleanup()
	result, err := p.Parse(context.Background(), reportID, emptyOrg, repo, "feature/x",
		loadFixture(t, "occurrence_baseline.sarif.json"))
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if !result.BaselineMissed || result.BaselineBranchesStoredTotal != 0 || len(result.BaselineBranchesStored) != 0 {
		t.Fatalf("no baselines stored: missed=%v stored=%v total=%d; want true / [] / 0",
			result.BaselineMissed, result.BaselineBranchesStored, result.BaselineBranchesStoredTotal)
	}
}
