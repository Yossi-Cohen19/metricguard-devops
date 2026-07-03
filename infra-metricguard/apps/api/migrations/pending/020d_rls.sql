-- 020d_rls.sql  (PENDING — applied as a COORDINATED step, NOT auto-run)
--
-- B-2 / G4 Issue 4: row-level security for defense-in-depth tenant isolation.
-- A single missed `WHERE org_id = $1` in any handler is currently a mass
-- cross-tenant breach with no tripwire; RLS makes the database itself enforce
-- isolation.
--
-- WHY PENDING (do NOT drop into migrations/):
-- FORCE ROW LEVEL SECURITY applies to EVERY role except BYPASSRLS roles. If this
-- runs while the API still connects only as the master role with no per-request
-- `app.org_id` set, every tenant query returns zero rows -> total outage. It must
-- be applied TOGETHER with the deploy that:
--   1. provisions the `metricguard_app` login role's password (ops/ESO), and
--   2. ships the two-pool code (tenant requests -> metricguard_app + SET LOCAL
--      app.org_id; background/admin/migrations -> the master role, which keeps
--      BYPASSRLS).
-- Until then the code path falls back to the master pool (RLS inert), so shipping
-- the code without applying this migration is safe.
--
-- RDS NOTE (verify on staging before applying): the master role must be able to
-- (a) own the tables (it does) and (b) be unaffected by FORCE RLS for background
-- jobs. On RDS the master is rds_superuser; confirm `ALTER ROLE <master>
-- BYPASSRLS` is permitted (run the staging smoke). If not, background/admin must
-- move to their own BYPASSRLS role too.
--
-- Idempotent.

-- 1. The non-bypass request role. Password is set out-of-band (ESO-synced):
--    ALTER ROLE metricguard_app PASSWORD '<from env db-app-credentials secret>';
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'metricguard_app') THEN
        CREATE ROLE metricguard_app LOGIN;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO metricguard_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO metricguard_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO metricguard_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO metricguard_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO metricguard_app;
-- metricguard_app is intentionally NOT granted BYPASSRLS, so RLS enforces for it.

-- 2. Enable + FORCE RLS and an org-isolation policy on every org-scoped table.
--    processed_stripe_events is excluded (global idempotency log, no org_id).
DO $$
DECLARE
    t TEXT;
    tables TEXT[] := ARRAY[
        'licenses','sarif_reports','findings','integration_configs','teams',
        'baselines','policy_results','credit_purchases','scan_reservations',
        'coupon_redemptions','scan_errors','revoked_jwts','policy_bodies',
        'admin_audit_log','upload_receipts'
    ];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_org_isolation', t);
        EXECUTE format(
            'CREATE POLICY %I ON %I USING (org_id = current_setting(''app.org_id'', true)) '
            || 'WITH CHECK (org_id = current_setting(''app.org_id'', true))',
            t || '_org_isolation', t
        );
    END LOOP;
END $$;

-- 3. orgs: a tenant sees only its own row; provisioning sets app.org_id to the
--    new org id before INSERT (WITH CHECK passes).
ALTER TABLE orgs ENABLE ROW LEVEL SECURITY;
ALTER TABLE orgs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS orgs_self_isolation ON orgs;
CREATE POLICY orgs_self_isolation ON orgs
    USING (org_id = current_setting('app.org_id', true))
    WITH CHECK (org_id = current_setting('app.org_id', true));
