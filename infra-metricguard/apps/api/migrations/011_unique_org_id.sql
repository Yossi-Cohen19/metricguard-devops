-- 011_unique_org_id.sql
--
-- Close the cross-org license-takeover race window on /orgs/provision by
-- making org_id unique at the DB layer. The handler's SELECT EXISTS
-- followed by INSERT (with PostgreSQL's default READ COMMITTED isolation)
-- is a TOCTOU window; concurrent Clerk webhook retries or the frontend
-- proxy fallback can double-INSERT a single org. Once this constraint
-- exists, the handler switches to INSERT … ON CONFLICT (org_id) DO
-- NOTHING RETURNING, collapsing the race into a no-op.
--
-- Companion cross-witnesses: G3-02 (this audit), G2-Issue-7 (Stripe
-- webhook race), G4 (broader DDL sweep — Sprint 44 owns the wider
-- UNIQUE/RLS work; this slice ships in Sprint 28 because G3-01's fix
-- depends on a UNIQUE-backed ON CONFLICT to be race-safe).

-- Drop any duplicate rows first, keeping the earliest row per org_id
-- (older row wins; later writers' keys become tombstones). Runs as a
-- no-op on a clean DB because LICENSES is partitioned by created_at.
DELETE FROM licenses a USING licenses b
    WHERE a.org_id = b.org_id
      AND a.created_at > b.created_at;

ALTER TABLE licenses
    ADD CONSTRAINT licenses_org_id_unique UNIQUE (org_id);
