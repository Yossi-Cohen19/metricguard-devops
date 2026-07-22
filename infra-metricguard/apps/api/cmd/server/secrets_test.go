package main

import "testing"

func TestPruneRevokedJWTsSQLCoversTokenAndGraceLifetime(t *testing.T) {
	// 30-day connected JWT + the longest shipped 7-day CLI grace + 1-day
	// safety = 38 days. Current clients use 72 hours, but old clients remain a
	// compatibility concern until their tokens and grace windows have expired.
	// This is a joint client/server security invariant: shortening it can make
	// a revoked but grace-valid token disappear from a full signed resync.
	want := `DELETE FROM revoked_jwts WHERE revoked_at < NOW() - INTERVAL '38 days'`
	if pruneRevokedJWTsSQL != want {
		t.Fatalf("prune SQL drifted:\n got: %q\nwant: %q", pruneRevokedJWTsSQL, want)
	}
}

func TestRevocationSnapshotCapacityAlertsAtFirstUnreachableEntry(t *testing.T) {
	if revocationSnapshotCapacityExceeded(224_000) {
		t.Fatal("224000 retained revocations must fit the bounded client resync")
	}
	if !revocationSnapshotCapacityExceeded(224_001) {
		t.Fatal("224001 retained revocations must raise the operator overflow alert")
	}
}

// TestPruneProcessedStripeEventsSQL covers G4 Issue 9: processed_stripe_events
// must have a bounded retention DELETE. A live-DB integration test rides the
// owed Sprint-3/13 DB-gated test work (same as pruneRevokedJWTs); this guards
// the query shape and the 30-day window against accidental edits.
func TestPruneProcessedStripeEventsSQL(t *testing.T) {
	want := `DELETE FROM processed_stripe_events WHERE received_at < NOW() - INTERVAL '30 days'`
	if pruneProcessedStripeEventsSQL != want {
		t.Fatalf("prune SQL drifted:\n got: %q\nwant: %q", pruneProcessedStripeEventsSQL, want)
	}
}
