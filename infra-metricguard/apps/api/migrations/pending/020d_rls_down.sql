-- pending/020d_rls_down.sql
--
-- Reverse of 020d_rls.sql. Drops the policies, disables RLS on every tenant
-- table + orgs, revokes the explicit grants/default privileges, and drops the
-- metricguard_app role created by the up migration.
--
-- The only external irreversibility is operator state attached after 020d:
-- active sessions or extra objects owned by metricguard_app can block DROP ROLE.
-- In that case this down migration fails loudly; terminate/reassign that
-- operator-created state before retrying.
--
-- Run order: roll the API back to the master-pool-only image FIRST, then apply.
--
-- Idempotent.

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
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_org_isolation', t);
        EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
    END LOOP;
END $$;

DROP POLICY IF EXISTS orgs_self_isolation ON orgs;
ALTER TABLE orgs NO FORCE ROW LEVEL SECURITY;
ALTER TABLE orgs DISABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'metricguard_app') THEN
        ALTER DEFAULT PRIVILEGES IN SCHEMA public
            REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM metricguard_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public
            REVOKE USAGE, SELECT ON SEQUENCES FROM metricguard_app;

        REVOKE SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM metricguard_app;
        REVOKE USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public FROM metricguard_app;
        REVOKE USAGE ON SCHEMA public FROM metricguard_app;

        IF EXISTS (
            SELECT 1
            FROM pg_class
            WHERE relowner = 'metricguard_app'::regrole
        ) THEN
            RAISE EXCEPTION '020d_rls_down: metricguard_app owns database objects; reassign/drop them before DROP ROLE';
        END IF;
    END IF;
END $$;

DROP ROLE IF EXISTS metricguard_app;
