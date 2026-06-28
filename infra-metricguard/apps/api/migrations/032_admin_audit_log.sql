-- 032_admin_audit_log.sql
--
-- Phase 5 Batch D (P5-ADMIN-012) — founder super-admin mutation audit log.
--
-- Every super-admin MUTATION (disable/re-enable org, grant/revoke credits,
-- rotate/revoke license) writes exactly one append-only row here IN THE SAME
-- TRANSACTION as the change, capturing actor / org / action / reason and the
-- before/after safe state. The founder admin surface was read-only before
-- Batch D; this table is the spine of the mutation safety model.
--
-- `action_id` is a client-minted UUID that doubles as the idempotency key:
-- the mutation handler claims it via INSERT ... ON CONFLICT (action_id) DO
-- NOTHING inside the mutation transaction, so a double-click or proxy retry is
-- exactly-once (the second attempt finds the id already claimed and no-ops).
--
-- `reason` is NOT NULL by construction — P5-ADMIN-011 requires a reason on
-- every dangerous action, enforced both in the UI and here.
--
-- There is intentionally NO foreign key to `orgs`: an audit row MUST survive
-- the deletion of the org it describes (a future hard-delete must not cascade
-- away its own evidence).

CREATE TABLE IF NOT EXISTS admin_audit_log (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    action_id      TEXT NOT NULL UNIQUE,
    actor_user_id  TEXT NOT NULL,
    org_id         TEXT NOT NULL,
    action         TEXT NOT NULL,
    reason         TEXT NOT NULL,
    before_state   JSONB,
    after_state    JSONB,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_org
    ON admin_audit_log (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created
    ON admin_audit_log (created_at DESC);
