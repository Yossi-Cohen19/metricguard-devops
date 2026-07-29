package parser

import (
	"context"
	"testing"

	"github.com/metricguard/api/internal/model"
)

// The scanner's LcflStatus enum grew from 5 members to 10 in the 2026-07-30
// LCFL safety lane. Migration 023 pinned the CHECK constraint on
// findings.lcfl_status to the original 5, and nothing widened it until
// migration 048.
//
// The failure mode was not "that row is dropped". insertFinding keeps no
// allowlist (the database is the authority), and its error propagates out of
// Parse(), which aborts the single enclosing transaction — so one
// unrepresentable status rejected the ENTIRE report.
//
// And NO_DATA is the MODAL outcome for a shift-left scanner: the code being
// scanned has not shipped, so the series does not exist in the live backend.
// The first LCFL-enabled `--upload` was therefore the one that would fail.
//
// The always-on drift guard lives on the Python side
// (tests/test_lcfl_safety_contracts.py::
// test_every_lcfl_status_is_accepted_by_the_saas_check_constraint), where the
// enum and the migration SQL are both readable. This test is the other half:
// it drives the real INSERT against a real constraint, which is the only way
// to catch a constraint that exists but was never applied to the database the
// API actually talks to.
//
// Gated on MG_TEST_DB_DSN, mirroring goldenTestPool. Run via:
//
//	make local-up
//	MG_TEST_DB_DSN=postgres://… go test ./internal/parser -run TestLCFLStatus -v
func TestLCFLStatusValuesSurviveInsert(t *testing.T) {
	pool := goldenTestPool(t)
	defer pool.Close()

	// Every member of the scanner's LcflStatus enum. Keep in lockstep with
	// metricguard/models/finding.py::LcflStatus.
	statuses := []string{
		"NOT_QUERIED",
		"OBSERVED_BOUNDED",
		"OBSERVED_GRAY_ZONE",
		"OBSERVED_UNBOUNDED",
		"NO_DATA",
		"METRIC_NAME_UNRESOLVED",
		"PROVIDER_AUTH_FAILED",
		"PROVIDER_UNAVAILABLE",
		"PROVIDER_ERROR",
		"TIER_DISABLED",
	}

	reportID, cleanup := seedGoldenRun(t, pool, "org_lcfl_status", "repo/lcfl")
	defer cleanup()

	ctx := context.Background()
	for _, status := range statuses {
		t.Run(status, func(t *testing.T) {
			var got *string
			err := pool.QueryRow(ctx,
				`INSERT INTO findings
				   (report_id, org_id, repository, rule_id, severity, lcfl_status)
				 VALUES ($1, $2, $3, 'MG-PY-001', 'high', $4)
				 RETURNING lcfl_status`,
				reportID, "org_lcfl_status", "repo/lcfl", status,
			).Scan(&got)
			if err != nil {
				t.Fatalf("lcfl_status %q rejected by the database: %v\n"+
					"This rejects the WHOLE report, not just this row — "+
					"insertFinding's error aborts Parse()'s transaction. "+
					"Add a migration widening the findings.lcfl_status CHECK.",
					status, err)
			}
			if got == nil || *got != status {
				t.Fatalf("lcfl_status round-trip mismatch: wrote %q, read %v",
					status, got)
			}
		})
	}
}

// An unknown status must still be rejected. Widening the CHECK to 10 members
// must not have replaced it with something permissive: the constraint is the
// only thing standing between a typo in the emitter and silently unqueryable
// dashboard state.
func TestUnknownLCFLStatusIsStillRejected(t *testing.T) {
	pool := goldenTestPool(t)
	defer pool.Close()

	reportID, cleanup := seedGoldenRun(t, pool, "org_lcfl_bad", "repo/lcfl-bad")
	defer cleanup()

	_, err := pool.Exec(context.Background(),
		`INSERT INTO findings
		   (report_id, org_id, repository, rule_id, severity, lcfl_status)
		 VALUES ($1, $2, $3, 'MG-PY-001', 'high', 'NOT_A_REAL_STATUS')`,
		reportID, "org_lcfl_bad", "repo/lcfl-bad",
	)
	if err == nil {
		t.Fatal("an unknown lcfl_status was accepted — the CHECK constraint " +
			"is missing or was widened to permit arbitrary text")
	}
}

// Keep the model import referenced so this file does not drift out of the
// package's import set if the round-trip above is ever rewritten to go
// through resultToFinding.
var _ = model.Finding{}
