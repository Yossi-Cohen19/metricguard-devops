# Pending migrations (NOT auto-applied)

The API migration runner globs `migrations/*.sql` (non-recursive) at startup, so
files in this `pending/` subdirectory are **never auto-applied** — exactly like
`down/`.

A migration lives here when it must be applied as a **deliberate, separate step
after a prior deploy has fully rolled out**, not in the same boot that ships the
code which depends on it.

## 021_drop_plaintext_secrets.sql (B-1)

Drops the plaintext `licenses.key`, `licenses.jwt_token`, and
`integration_configs.config` columns once the encrypted columns
(`key_hash`, `jwt_token_enc`, `config_enc`, added by 019/020) carry the live
values and the Go startup backfill (`backfillEncryptedSecrets`) has emptied
every plaintext value.

**Applying it before the 019/020 deploy is fully rolled out causes an auth
outage** (a pre-019 pod still runs `WHERE key = $1`). Apply it only after:

1. The new image (reads `key_hash` / `*_enc`) is fully rolled out (zero old pods).
2. Backfill is confirmed complete (see the SQL header for the count checks).

To apply: move the file into `migrations/` (or run it via psql) and run the
migrate job. This is the step that fully meets the "no plaintext secret at rest"
launch bar — until it runs, the emptied plaintext columns still exist (holding
`''` / `'{}'`), and dual-read keeps old rows working.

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
