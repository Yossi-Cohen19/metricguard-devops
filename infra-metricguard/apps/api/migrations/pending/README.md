# Pending migrations (NOT auto-applied)

The API migration runner globs `migrations/*.sql` (non-recursive) at startup, so
files in this `pending/` subdirectory are **never auto-applied** — exactly like
`down/`.

A migration lives here when it must be applied as a **deliberate, separate step
after a prior deploy has fully rolled out**, not in the same boot that ships the
code which depends on it.

The former `021_drop_plaintext_secrets.sql` was promoted into the normal applied
sequence as `036_drop_plaintext_secrets.sql` after the encrypted-column-only API
paths and fail-closed startup backfill were approved for rollout.

The former `020d_rls.sql` was promoted into the normal applied sequence as
`037_rls.sql` during the coordinated production-window rollout after the app-role
secret path, master-role `BYPASSRLS`, and two-pool deploy sequence were verified.

## Queued

- **`043_validate_revoked_jwts_jti_canonical.sql`** — validates the historical
  rows behind the `revoked_jwts_jti_canonical_uuid` CHECK that `042` adds as
  `NOT VALID`. `042` deliberately does not validate existing rows, because a
  plain `ADD CONSTRAINT` scans the whole table inside the ALTER and one legacy
  non-canonical `jti` would abort the transactional migration and the deploy
  with it. `NOT VALID` still constrains every new `INSERT`/`UPDATE`, so the
  forward invariant holds immediately; this file closes the historical gap.
  Migration `042` archives any legacy tombstone byte-for-byte in the
  master-only `revoked_jwts_legacy_archive`. Do not delete or rewrite a legacy
  JTI merely to make validation pass; follow the source-disposition and
  38-day-minimum retirement procedure in the file header. Apply only after the
  audit query returns zero rows.
