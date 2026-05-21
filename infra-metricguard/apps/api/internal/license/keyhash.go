package license

import "crypto/sha256"

// HashKey returns the SHA-256 digest of a raw license key.
//
// A license key is a 160-bit CSPRNG bearer credential (see the key generator in
// internal/handler/license.go). It never needs to be re-derived server-side —
// the customer already holds it and the dashboard reads it from Clerk metadata,
// not the DB. So the DB stores only this hash (licenses.key_hash) and all
// lookups query `WHERE key_hash = $1`; a DB dump yields nothing usable.
//
// The bytes returned here MUST equal Postgres `digest(key, 'sha256')` (pgcrypto)
// so migration 019's in-SQL backfill and the Go lookup agree. TestHashKeyMatchesSQLDigest
// pins the known-answer vector; if this ever diverges the lookups silently miss.
func HashKey(raw string) []byte {
	sum := sha256.Sum256([]byte(raw))
	return sum[:]
}
