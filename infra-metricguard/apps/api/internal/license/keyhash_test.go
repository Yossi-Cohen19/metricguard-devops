package license

import (
	"encoding/hex"
	"testing"
)

// TestHashKeyMatchesSQLDigest pins the byte-for-byte agreement between
// license.HashKey (the Go lookup path) and Postgres `digest(key,'sha256')`
// (migration 019's backfill). The known-answer vector below is
// `printf 'mg_ent_test' | shasum -a 256`, which is exactly what
// `SELECT encode(digest('mg_ent_test','sha256'),'hex')` returns in pgcrypto.
// If HashKey ever diverges, hashed lookups silently miss every row.
func TestHashKeyMatchesSQLDigest(t *testing.T) {
	const wantHex = "1d6ffb138e07b7125dcbc4974520dd068deb397d4b9dbca72efaa56fed1ddc3e"
	got := hex.EncodeToString(HashKey("mg_ent_test"))
	if got != wantHex {
		t.Fatalf("HashKey(\"mg_ent_test\") = %s, want %s (must match Postgres digest(...,'sha256'))", got, wantHex)
	}
}

func TestHashKeyDeterministicAndDistinct(t *testing.T) {
	a := HashKey("mg_ent_aaaa")
	b := HashKey("mg_ent_aaaa")
	c := HashKey("mg_ent_bbbb")
	if string(a) != string(b) {
		t.Fatalf("HashKey not deterministic")
	}
	if string(a) == string(c) {
		t.Fatalf("distinct keys hashed to the same value")
	}
	if len(a) != 32 {
		t.Fatalf("expected 32-byte SHA-256, got %d", len(a))
	}
}
