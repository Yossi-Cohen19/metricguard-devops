-- Roll back signed revocation snapshot cursor state. Apply only together with
-- an API binary that no longer queries or signs sequence-based snapshots.

DROP TRIGGER IF EXISTS revoked_jwts_advance_snapshot_generation
    ON public.revoked_jwts;

DROP FUNCTION IF EXISTS public.advance_revocation_snapshot_generation();
DROP TABLE IF EXISTS public.revocation_snapshot_state;
DROP INDEX IF EXISTS public.idx_revoked_jwts_sequence;

ALTER TABLE public.revoked_jwts
    DROP CONSTRAINT IF EXISTS revoked_jwts_jti_canonical_uuid;

-- Restore the broad pre-042 request-role privilege shape established by 037.
GRANT INSERT, UPDATE, DELETE ON TABLE public.revoked_jwts TO metricguard_app;

ALTER SEQUENCE IF EXISTS public.revoked_jwts_sequence_seq OWNED BY NONE;

ALTER TABLE public.revoked_jwts
    DROP COLUMN IF EXISTS sequence;

DROP SEQUENCE IF EXISTS public.revoked_jwts_sequence_seq;
