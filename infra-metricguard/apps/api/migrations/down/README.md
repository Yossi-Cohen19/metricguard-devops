# Migration DOWN scripts

This directory contains hand-written DOWN scripts paired to forward
migrations under `apps/api/migrations/`. They exist to satisfy G4 Issue
10 — every migration must have a documented inverse so a bad deploy
can be reverted without bespoke incident-time SQL.

## Coverage policy

Sprint 44 (G4) ships DOWN scripts for migrations **011 onwards** —
i.e. every migration shipped under the R912 pre-launch campaign and
forward. Migrations 001 through 010 predate the policy. Their DOWN
path is documented in the rollback runbook (see
[`OPERATIONS_MANUAL.md`](../../../../OPERATIONS_MANUAL.md) §6) as
"restore from RDS snapshot" — a full forward-only history was the
original design assumption and rewriting inverses for those would be
disproportionate to the residual risk (RDS automated daily snapshots
+ 7-day PITR window cover the gap).

## Invocation

DOWN scripts are NOT auto-applied by the API server. They are manual
recovery tools — run by an operator from a psql shell after a bad
migration is identified and the application has been rolled back to
a prior image.

```bash
# 1. Roll back the API to the prior image (Helm/ArgoCD) FIRST so no
#    handler is reading the column being dropped.
# 2. Apply the DOWN script.
psql "$DB_CONNECTION_STRING" -v ON_ERROR_STOP=1 \
    -f apps/api/migrations/down/018_jwt_revocation_down.sql
# 3. Hand-edit schema_migrations to remove the row:
psql "$DB_CONNECTION_STRING" -c \
    "DELETE FROM schema_migrations WHERE filename = '018_jwt_revocation.sql'"
```

DOWN scripts are idempotent — re-running on a database where the DOWN
has already executed is a no-op (DROP IF EXISTS / similar guards).

## Index

| Forward                                              | DOWN                                                       |
|------------------------------------------------------|------------------------------------------------------------|
| 011_unique_org_id.sql                                | 011_unique_org_id_down.sql                                 |
| 012_backfill_label_name.sql                          | 012_backfill_label_name_down.sql (NULL — pure UPDATE)      |
| 013_license_rotation_cooldown.sql                    | 013_license_rotation_cooldown_down.sql                     |
| 014_stripe_idempotency_credit_unique_grace.sql       | 014_stripe_idempotency_credit_unique_grace_down.sql        |
| 015_baselines_unique.sql                             | 015_baselines_unique_down.sql                              |
| 016_schema_drift_cleanup.sql                         | 016_schema_drift_cleanup_down.sql                          |
| 017_sarif_retention_drop_scan_limit.sql              | 017_sarif_retention_drop_scan_limit_down.sql (PARTIAL)     |
| 018_jwt_revocation.sql                               | 018_jwt_revocation_down.sql                                |
| 019_license_key_hash.sql                             | 019_license_key_hash_down.sql                              |
| 020_encrypt_jwt_and_integration_secrets.sql          | 020_encrypt_jwt_and_integration_secrets_down.sql           |
| 020b_orgs_fk.sql                                     | 020b_orgs_fk_down.sql                                      |
| 020c_relax_key_constraints.sql                       | 020c_relax_key_constraints_down.sql                        |

Note on 012: the forward migration only UPDATEs existing rows
(`findings.label_name` back-fill) — there is no schema change to
reverse. The DOWN file documents the no-op explicitly so a reader
doesn't go searching.

Note on 017: dropping `licenses.scan_limit` is a one-way schema
change. The DOWN file re-adds the column with DEFAULT 0 (matching
what onboarding.go used to write) but cannot recover pre-drop values
— restore from snapshot if those are needed.
