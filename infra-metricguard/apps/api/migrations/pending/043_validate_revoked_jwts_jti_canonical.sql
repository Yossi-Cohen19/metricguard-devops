-- 043 — validate the historical rows behind revoked_jwts_jti_canonical_uuid.
--
-- NOT auto-applied. Lives in pending/ because it must run as a deliberate,
-- separate step AFTER 042 has rolled out and any legacy rows are remediated.
--
-- Why it is separate: 042 adds the CHECK as NOT VALID so a single legacy
-- non-canonical jti cannot abort the transactional deploy. NOT VALID already
-- enforces the predicate on every new INSERT/UPDATE, so the forward-looking
-- invariant holds from the moment 042 lands. This file closes the remaining
-- gap by validating the pre-existing rows. Placing it in the normal applied
-- sequence would defeat the purpose entirely: the runner applies migrations in
-- filename order in a single pass, so it would execute immediately after 042
-- and re-introduce exactly the deploy-abort this design removes.
--
-- Operator procedure:
--   1. Confirm the audit query returns ZERO rows in the target environment:
--        SELECT jti, org_id, revoked_at FROM revoked_jwts
--         WHERE jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
--      STOP: do not delete or rewrite it. Deletion can reactivate the token;
--      changing the JTI revokes a different identity. Migration 042 preserves
--      every such row byte-for-byte in revoked_jwts_legacy_archive.
--
--      A separately reviewed Phase-4 retirement transaction may remove a live
--      legacy row only when all of these are proven:
--        * its jti/org_id/revoked_at/reason/sequence exactly match the archive;
--        * it is at least 38 days old (30-day JWT + the shipped legacy 7-day
--          grace + 1-day safety), unless the exact signed expiry and supported
--          client cutoff prove a later safe instant;
--        * deleting it cannot lower revocation_snapshot_state.generation or
--          reuse a sequence (cursor gaps remain intentional).
--      If a signature-verified source token proves the live row itself was
--      wrong, insert a tombstone for the proven original JTI; never overwrite
--      the historical row in place.
--   2. Apply this file.
--   3. Record the result in the Phase-4 deploy log.
--
-- VALIDATE CONSTRAINT takes only SHARE UPDATE EXCLUSIVE, so concurrent reads
-- and writes continue during the scan. It is idempotent: validating an
-- already-validated constraint is a no-op. If it raises, a legacy row was
-- missed in step 1 — remediate and re-run; nothing is left half-applied.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.revoked_jwts
        WHERE jti !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'check_violation',
            MESSAGE = 'legacy non-canonical revocation tombstones remain',
            DETAIL = 'preserve exact rows; complete the reviewed retirement procedure before validation';
    END IF;
END
$$;

ALTER TABLE public.revoked_jwts
    VALIDATE CONSTRAINT revoked_jwts_jti_canonical_uuid;
