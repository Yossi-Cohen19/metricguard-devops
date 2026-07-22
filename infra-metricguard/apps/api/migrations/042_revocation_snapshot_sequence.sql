-- 042_revocation_snapshot_sequence.sql
--
-- Signed revocation snapshots need a cursor that is lossless when many rows
-- share the same revoked_at timestamp. A database-assigned BIGINT sequence
-- provides that order. Sequence allocation is serialized on the singleton
-- generation row BEFORE each insert, and the lock is held until transaction
-- end. The trigger first locks the revocation owner's unique licenses row,
-- normalizing pre-042 insert-before-update binaries into the same
-- licenses -> singleton order as current writers. A later transaction therefore
-- cannot allocate or publish a higher cursor before an earlier revocation
-- commits or rolls back. Conflicts and rollbacks may consume gaps, but a
-- complete cursor can never skip a committed row. Generation also remains
-- monotonic after the 38-day revoked-JTI retention job prunes old rows.

CREATE SEQUENCE IF NOT EXISTS public.revoked_jwts_sequence_seq
    AS BIGINT
    START WITH 1
    INCREMENT BY 1
    MINVALUE 1;

ALTER TABLE public.revoked_jwts
    ADD COLUMN IF NOT EXISTS sequence BIGINT;

-- A revocation is a security tombstone, not ordinary tenant-owned content. It
-- must survive deletion of the org/license rows through the maximum JWT
-- lifetime and offline-grace retention horizon. The prior ON DELETE CASCADE FK
-- both erased that evidence without advancing generation and created a real
-- lock cycle: a revocation writer held licenses while its FK check waited on
-- orgs, while org deletion held orgs and its cascade waited on licenses.
--
-- The BEFORE INSERT trigger below replaces the FK's insert-time owner check
-- with a stronger live-license lock and fail-closed validation. Existing
-- tombstones intentionally remain attributable by their immutable org_id after
-- parent deletion until the bounded retention sweep removes them.
ALTER TABLE public.revoked_jwts
    DROP CONSTRAINT IF EXISTS revoked_jwts_org_id_fkey;

COMMENT ON COLUMN public.revoked_jwts.org_id IS
    'Immutable revocation-owner attribution retained after org/license deletion; new inserts require a live licenses row via assign_revocation_snapshot_sequence().';

-- Do not use nextval() as a column default. PostgreSQL evaluates defaults
-- before a BEFORE INSERT trigger, so two transactions could allocate N and
-- N+1, commit N+1 first, and publish a falsely complete generation that omits
-- the later-committing N row. The trigger installed below allocates only after
-- it holds the singleton row lock.
ALTER TABLE public.revoked_jwts
    ALTER COLUMN sequence DROP DEFAULT;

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

CREATE OR REPLACE FUNCTION public.assign_revocation_snapshot_sequence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    -- Migration 011 makes licenses.org_id unique. Lock that exact owner first
    -- so even a pre-042 binary whose source says INSERT revoked_jwts before
    -- UPDATE licenses actually acquires locks in licenses -> singleton order.
    -- SECURITY DEFINER keeps this compatibility seam independent of caller
    -- table privileges. Every currently deployed writer revokes a connected
    -- license JWT, so a missing row signals writer/schema drift: fail closed
    -- before consuming a cursor or changing the signed floor. Any future
    -- independent entitlement family must first define and provision its
    -- revocation lock owner rather than silently bypassing this order.
    PERFORM 1
    FROM public.licenses
    WHERE org_id = NEW.org_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'foreign_key_violation',
            MESSAGE = 'revocation owner license row is missing',
            DETAIL = format('revoked_jwts.org_id=%L has no matching licenses row', NEW.org_id),
            HINT = 'create or restore the license row before revoking its JWT';
    END IF;

    -- Lock the global floor after the owner license, allocate second. Both row
    -- locks survive through caller commit/rollback, so sequence order is also
    -- commit order for successful revoked_jwts inserts. Explicit
    -- caller-supplied values are overwritten.
    PERFORM 1
    FROM public.revocation_snapshot_state
    WHERE singleton = TRUE
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'revocation snapshot singleton state is missing';
    END IF;

    NEW.sequence := nextval('public.revoked_jwts_sequence_seq');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS revoked_jwts_assign_snapshot_sequence
    ON public.revoked_jwts;

CREATE TRIGGER revoked_jwts_assign_snapshot_sequence
BEFORE INSERT ON public.revoked_jwts
FOR EACH ROW
EXECUTE FUNCTION public.assign_revocation_snapshot_sequence();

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

-- Preserve every pre-hardening non-canonical tombstone byte-for-byte before
-- adding the forward-only CHECK. A tombstone cannot be made canonical by
-- rewriting its JTI: that would change the identity being revoked. Deleting it
-- can reactivate a still-usable legacy token. This master-only archive provides
-- immutable source evidence for the later Phase-4 disposition without a
-- parent FK that could cascade it away.
CREATE TABLE IF NOT EXISTS public.revoked_jwts_legacy_archive (
    jti         TEXT        PRIMARY KEY,
    org_id      TEXT        NOT NULL,
    revoked_at  TIMESTAMPTZ NOT NULL,
    reason      TEXT        NOT NULL,
    sequence    BIGINT      NOT NULL,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT revoked_jwts_legacy_archive_noncanonical
        CHECK (jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
);

REVOKE ALL ON TABLE public.revoked_jwts_legacy_archive FROM PUBLIC;
REVOKE ALL ON TABLE public.revoked_jwts_legacy_archive FROM metricguard_app;

INSERT INTO public.revoked_jwts_legacy_archive (
    jti, org_id, revoked_at, reason, sequence
)
SELECT jti, org_id, revoked_at, reason, sequence
FROM public.revoked_jwts
WHERE jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
ON CONFLICT (jti) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.revoked_jwts AS live
        JOIN public.revoked_jwts_legacy_archive AS archived USING (jti)
        WHERE live.jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND (
              live.org_id IS DISTINCT FROM archived.org_id
              OR live.revoked_at IS DISTINCT FROM archived.revoked_at
              OR live.reason IS DISTINCT FROM archived.reason
              OR live.sequence IS DISTINCT FROM archived.sequence
          )
    ) THEN
        RAISE EXCEPTION 'legacy revocation archive differs from the live tombstone';
    END IF;
END
$$;

-- License and deep-scan JWTs are minted with uuid.NewString(), and revocation
-- writers copy only the jti extracted from those signature-verified tokens.
-- The bounded wire-size proof depends on that source invariant.
--
-- The constraint is added NOT VALID deliberately. A plain ADD CONSTRAINT makes
-- PostgreSQL validate every pre-existing row inside this ALTER TABLE, so one
-- legacy non-canonical jti would abort the whole transactional migration and
-- take the deploy down with it. NOT VALID:
--   * avoids this CHECK's full-table validation scan and legacy-row abort, and
--   * still enforces the predicate on every subsequent INSERT/UPDATE, which is
--     the property that actually matters -- no NEW row can ever be
--     non-canonical.
-- Other statements in 042 still backfill and alter the table; deploy it in the
-- normal controlled migration window rather than treating the whole file as
-- lock-free.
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
            'already constrained and exact rows are preserved in '
            'revoked_jwts_legacy_archive. Do not delete or rewrite their JTIs; '
            'follow the source-disposition and retirement procedure before applying '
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
REVOKE ALL ON FUNCTION public.assign_revocation_snapshot_sequence() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.advance_revocation_snapshot_generation() FROM PUBLIC;
