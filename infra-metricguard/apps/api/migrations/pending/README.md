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

## 020d_rls.sql (B-2)

Enables and forces row-level security on every tenant-scoped table, with
`metricguard_app` as the non-`BYPASSRLS` request role. This stays pending because
applying it before the API is deployed with request-role credentials and
per-request `SET LOCAL app.org_id` would turn tenant reads into empty result
sets.

Apply only as a coordinated staging/prod step:

1. Provision the `metricguard_app` password through the normal secret path.
2. Deploy an image configured with `MG_DB_APP_USER` and `MG_REQUIRE_RLS=1`.
3. Apply `020d_rls.sql` through the migration job or `psql`.
4. Run the RLS smoke:

   ```bash
   MG_TEST_DB_DSN='postgres://<master-redacted>@...' \
   MG_TEST_DB_APP_DSN='postgres://metricguard_app:<redacted>@...' \
   infra-metricguard/scripts/smoke/rls_staging_smoke.sh
   ```

The smoke verifies that the request role is not `BYPASSRLS`, every tenant table
has `FORCE ROW LEVEL SECURITY`, every org-isolation policy exists, and the Go
`TestRLS_*` integration tests deny cross-org reads and writes.
