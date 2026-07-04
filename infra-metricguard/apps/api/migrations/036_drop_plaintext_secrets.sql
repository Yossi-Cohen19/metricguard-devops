-- 036_drop_plaintext_secrets.sql
--
-- B-1 bar-closing step: removes the legacy plaintext secret columns after the
-- encrypted/hash columns carry the live values:
--
--   licenses.key                 -> licenses.key_hash
--   licenses.jwt_token           -> licenses.jwt_token_enc
--   integration_configs.config   -> integration_configs.config_enc
--
-- This migration is destructive-forward. The startup backfill must have already
-- moved every recoverable secret into its encrypted column and cleared plaintext
-- values. If any plaintext value or required encrypted/hash value is still
-- missing, fail loudly before dropping columns.
--
-- Idempotent for direct re-runs: if a legacy column is already gone, its checks
-- and DROP are skipped.

DO $$
DECLARE
    bad_count BIGINT;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'licenses' AND column_name = 'key'
    ) THEN
        SELECT count(*) INTO bad_count FROM licenses WHERE key IS NOT NULL;
        IF bad_count > 0 THEN
            RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.key still has % plaintext value(s)', bad_count;
        END IF;
    END IF;

    SELECT count(*) INTO bad_count FROM licenses WHERE key_hash IS NULL;
    IF bad_count > 0 THEN
        RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.key_hash missing for % row(s)', bad_count;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'licenses' AND column_name = 'jwt_token'
    ) THEN
        SELECT count(*) INTO bad_count FROM licenses WHERE COALESCE(jwt_token, '') <> '';
        IF bad_count > 0 THEN
            RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.jwt_token still has % plaintext value(s)', bad_count;
        END IF;
    END IF;

    SELECT count(*) INTO bad_count FROM licenses WHERE jwt_token_enc IS NULL;
    IF bad_count > 0 THEN
        RAISE EXCEPTION '036_drop_plaintext_secrets: licenses.jwt_token_enc missing for % row(s)', bad_count;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'integration_configs' AND column_name = 'config'
    ) THEN
        SELECT count(*) INTO bad_count
        FROM integration_configs
        WHERE config IS NULL OR config IS DISTINCT FROM '{}'::jsonb;
        IF bad_count > 0 THEN
            RAISE EXCEPTION '036_drop_plaintext_secrets: integration_configs.config still has % plaintext/non-empty value(s)', bad_count;
        END IF;
    END IF;

    SELECT count(*) INTO bad_count FROM integration_configs WHERE config_enc IS NULL;
    IF bad_count > 0 THEN
        RAISE EXCEPTION '036_drop_plaintext_secrets: integration_configs.config_enc missing for % row(s)', bad_count;
    END IF;
END $$;

DROP INDEX IF EXISTS idx_licenses_key;
DROP INDEX IF EXISTS idx_integration_configs_config_gin;

ALTER TABLE licenses            DROP COLUMN IF EXISTS key;
ALTER TABLE licenses            DROP COLUMN IF EXISTS jwt_token;
ALTER TABLE integration_configs DROP COLUMN IF EXISTS config;
