package main

import "testing"

func TestPruneRevokedJWTsSQLCoversTokenAndGraceLifetime(t *testing.T) {
	// 30-day connected JWT + 72-hour CLI grace + 1-day safety = 34 days.
	// This is a joint client/server security invariant: shortening it can make
	// a revoked but grace-valid token disappear from a full signed resync.
	want := `DELETE FROM revoked_jwts WHERE revoked_at < NOW() - INTERVAL '34 days'`
	if pruneRevokedJWTsSQL != want {
		t.Fatalf("prune SQL drifted:\n got: %q\nwant: %q", pruneRevokedJWTsSQL, want)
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
