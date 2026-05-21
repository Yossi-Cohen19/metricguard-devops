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
