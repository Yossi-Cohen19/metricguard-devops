-- 025_policy_bodies.sql
--
-- Plan 2 Pre-flight #5 (2026-06-01): persistent storage for policy YAML
-- bodies so the dashboard PolicySourcePanel (Spec 2 §6.2(d), Plan Inc 4
-- Task 4.7) can render the active policy inline instead of falling back
-- to a hash-only display. The body is content-addressed by SHA256 — the
-- same hash already stored on policy_results.policy_hash — so a single
-- body row is shared across every evaluation that ran with the same
-- policy.
--
-- (policy_hash, org_id) is the PK rather than policy_hash alone so the
-- GET endpoint can scope its lookup to the requesting org without
-- leaking another org's YAML when a starter policy with an identical
-- hash is shared across tenants. RLS on the table is enforced through
-- the existing OrgScopedDB SET LOCAL app.org_id pattern (no per-table
-- policy change needed for the org-scoped reads here).
--
-- The CLI does not yet send policy_body on upload; the SaaS-side schema
-- + handler land first so that when a CLI release wires it up the dash
-- gets the panel content immediately, with no further migration step.

CREATE TABLE IF NOT EXISTS policy_bodies (
    policy_hash    TEXT NOT NULL,
    org_id         VARCHAR(255) NOT NULL REFERENCES orgs(org_id) ON DELETE CASCADE,
    body           TEXT NOT NULL,
    first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (policy_hash, org_id)
);

CREATE INDEX IF NOT EXISTS policy_bodies_org_id_idx ON policy_bodies (org_id);
