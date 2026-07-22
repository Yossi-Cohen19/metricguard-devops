-- 042_revocation_snapshot_sequence.sql
--
-- Signed revocation snapshots need a cursor that is lossless when many rows
-- share the same revoked_at timestamp. A database-assigned BIGINT sequence
-- provides that order. The singleton generation row is advanced by an AFTER
-- INSERT trigger, so sequence values consumed by conflicts or rolled-back
-- transactions never become a falsely complete snapshot ceiling. Generation
-- also remains monotonic after the 34-day revoked-JTI retention job prunes old
-- rows.

CREATE SEQUENCE IF NOT EXISTS public.revoked_jwts_sequence_seq
    AS BIGINT
    START WITH 1
    INCREMENT BY 1
    MINVALUE 1;

ALTER TABLE public.revoked_jwts
    ADD COLUMN IF NOT EXISTS sequence BIGINT;

ALTER TABLE public.revoked_jwts
    ALTER COLUMN sequence
    SET DEFAULT nextval('public.revoked_jwts_sequence_seq');

-- Existing rows predate the cursor. Backfill deterministically so rows with an
-- equal timestamp still receive a stable total order.
WITH current_max AS (
    SELECT COALESCE(MAX(sequence), 0)::BIGINT AS value
    FROM public.revoked_jwts
), ordered AS (
    SELECT
        jti,
        row_number() OVER (ORDER BY revoked_at ASC, jti ASC)::BIGINT AS ordinal
    FROM public.revoked_jwts
    WHERE sequence IS NULL
)
UPDATE public.revoked_jwts AS revoked
SET sequence = current_max.value + ordered.ordinal
FROM current_max, ordered
WHERE revoked.jti = ordered.jti;

CREATE TABLE IF NOT EXISTS public.revocation_snapshot_state (
    singleton  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    generation BIGINT NOT NULL CHECK (generation >= 0)
);

-- Never move the underlying sequence backward on an idempotent/manual re-run.
-- Row retention can leave MAX(revoked_jwts.sequence)=0 while the durable
-- generation and sequence position are both higher.
WITH sequence_position AS (
    SELECT CASE WHEN is_called THEN last_value ELSE 0 END::BIGINT AS value
    FROM public.revoked_jwts_sequence_seq
), target AS (
    SELECT GREATEST(
        COALESCE((SELECT MAX(sequence) FROM public.revoked_jwts), 0),
        COALESCE((SELECT MAX(generation) FROM public.revocation_snapshot_state), 0),
        (SELECT value FROM sequence_position)
    )::BIGINT AS value
)
SELECT setval(
    'public.revoked_jwts_sequence_seq',
    GREATEST(target.value, 1),
    target.value > 0
)
FROM target;

ALTER TABLE public.revoked_jwts
    ALTER COLUMN sequence SET NOT NULL;

ALTER SEQUENCE public.revoked_jwts_sequence_seq
    OWNED BY public.revoked_jwts.sequence;

CREATE UNIQUE INDEX IF NOT EXISTS idx_revoked_jwts_sequence
    ON public.revoked_jwts (sequence);

INSERT INTO public.revocation_snapshot_state (singleton, generation)
VALUES (
    TRUE,
    COALESCE((SELECT MAX(sequence) FROM public.revoked_jwts), 0)
)
ON CONFLICT (singleton) DO UPDATE
SET generation = GREATEST(
    public.revocation_snapshot_state.generation,
    EXCLUDED.generation
);

CREATE OR REPLACE FUNCTION public.advance_revocation_snapshot_generation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    INSERT INTO public.revocation_snapshot_state (singleton, generation)
    VALUES (TRUE, NEW.sequence)
    ON CONFLICT (singleton) DO UPDATE
    SET generation = GREATEST(
        public.revocation_snapshot_state.generation,
        EXCLUDED.generation
    );
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS revoked_jwts_advance_snapshot_generation
    ON public.revoked_jwts;

CREATE TRIGGER revoked_jwts_advance_snapshot_generation
AFTER INSERT ON public.revoked_jwts
FOR EACH ROW
EXECUTE FUNCTION public.advance_revocation_snapshot_generation();

-- License and deep-scan JWTs are minted with uuid.NewString(), and revocation
-- writers copy only the jti extracted from those signature-verified tokens.
-- The bounded wire-size proof depends on that source invariant.
--
-- The constraint is added NOT VALID deliberately. A plain ADD CONSTRAINT makes
-- PostgreSQL validate every pre-existing row inside this ALTER TABLE, so one
-- legacy non-canonical jti would abort the whole transactional migration and
-- take the deploy down with it. NOT VALID:
--   * applies instantly, with no full-table scan and no long lock, and
--   * still enforces the predicate on every subsequent INSERT/UPDATE, which is
--     the property that actually matters -- no NEW row can ever be
--     non-canonical.
-- Pre-existing rows are reported loudly below rather than aborting, and full
-- validation of the historical rows is a deliberate, separately-applied step:
--   migrations/pending/043_validate_revoked_jwts_jti_canonical.sql
--
-- Defense in depth is unchanged: license/revocation.go validRevocationJTI()
-- independently refuses to SIGN any snapshot containing a non-canonical jti,
-- so a legacy row degrades that endpoint fail-closed; it can never be served.
--
-- Mandatory read-only pre-deploy audit (run against prod AND staging first):
--   SELECT jti, org_id, revoked_at FROM revoked_jwts
--    WHERE jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
DO $$
DECLARE
    offending BIGINT;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'revoked_jwts_jti_canonical_uuid'
          AND conrelid = 'public.revoked_jwts'::regclass
    ) THEN
        ALTER TABLE public.revoked_jwts
            ADD CONSTRAINT revoked_jwts_jti_canonical_uuid
            CHECK (jti ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
            NOT VALID;
    END IF;

    SELECT COUNT(*) INTO offending
    FROM public.revoked_jwts
    WHERE jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    IF offending > 0 THEN
        RAISE WARNING
            'revoked_jwts holds % legacy non-canonical jti row(s). New rows are '
            'already constrained. Remediate them, then apply '
            'migrations/pending/043_validate_revoked_jwts_jti_canonical.sql. '
            'Until then license/revocation.go refuses to sign snapshots '
            '(fail-closed).', offending;
    END IF;
END
$$;

-- The endpoint and every revocation writer use the BYPASSRLS/master pool. The
-- tenant request role inherited broad table DML from 037_rls; remove it here so
-- it cannot explicitly choose/update a huge sequence, advance the trigger's
-- generation ceiling, delete revocations, or consume cursor values.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.revoked_jwts FROM metricguard_app;
REVOKE ALL ON TABLE public.revocation_snapshot_state FROM metricguard_app;
REVOKE ALL ON SEQUENCE public.revoked_jwts_sequence_seq FROM metricguard_app;
REVOKE ALL ON FUNCTION public.advance_revocation_snapshot_generation() FROM PUBLIC;
