-- 020b_orgs_fk.sql
--
-- B-2 / G4 Issue 5 (P1) — org_id was a free-form TEXT column on 12 tenant
-- tables with no referencing `orgs` table and no FK, so referential integrity
-- and GDPR/SOC2 "delete my data" were entirely app-layer (a typo'd org_id
-- silently orphaned a tenant; deletion was a hand-written multi-table script).
--
-- This adds the `orgs` backbone + a FOREIGN KEY (org_id) ... ON DELETE CASCADE
-- on every tenant table, so deleting an org row removes all its data atomically.
--
-- NOTE on RLS (G4 Issue 4): row-level security is intentionally NOT in this
-- migration. Correct RLS requires every tenant query to run inside a tx with
-- `SET LOCAL app.org_id` — a cross-cutting handler/pool change whose failure
-- mode (a missed SET LOCAL → zero rows) is more dangerous to rush into the
-- secrets pass than to land deliberately. It is carried as a scoped follow-up
-- (see prompts/r2_fix/sprint_03_b1_design.md §4.2 + the Sprint 4 handover).
--
-- Idempotent: IF NOT EXISTS table, ON CONFLICT backfill, DROP CONSTRAINT IF
-- EXISTS before each ADD (avoids the migration-011 bare-ADD re-run-abort footgun).

CREATE TABLE IF NOT EXISTS orgs (
    org_id     TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

-- Backfill every org_id that already appears in any tenant table BEFORE adding
-- the FKs, or the constraint validation would fail on existing rows.
INSERT INTO orgs (org_id)
SELECT org_id FROM (
    SELECT org_id FROM licenses
    UNION SELECT org_id FROM sarif_reports
    UNION SELECT org_id FROM findings
    UNION SELECT org_id FROM integration_configs
    UNION SELECT org_id FROM teams
    UNION SELECT org_id FROM baselines
    UNION SELECT org_id FROM policy_results
    UNION SELECT org_id FROM credit_purchases
    UNION SELECT org_id FROM scan_reservations
    UNION SELECT org_id FROM coupon_redemptions
    UNION SELECT org_id FROM scan_errors
    UNION SELECT org_id FROM revoked_jwts
) all_orgs
WHERE org_id IS NOT NULL AND org_id <> ''
ON CONFLICT (org_id) DO NOTHING;

-- Add the FK on each tenant table. processed_stripe_events is intentionally
-- excluded — it is a global idempotency log with no org_id.
DO $$
DECLARE
    t TEXT;
    tables TEXT[] := ARRAY[
        'licenses','sarif_reports','findings','integration_configs','teams',
        'baselines','policy_results','credit_purchases','scan_reservations',
        'coupon_redemptions','scan_errors','revoked_jwts'
    ];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', t, t || '_org_id_fkey');
        EXECUTE format(
            'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (org_id) REFERENCES orgs(org_id) ON DELETE CASCADE',
            t, t || '_org_id_fkey'
        );
    END LOOP;
END $$;
