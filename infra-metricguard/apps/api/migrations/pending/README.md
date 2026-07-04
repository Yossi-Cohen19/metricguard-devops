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

No pending migrations are queued at this time.
