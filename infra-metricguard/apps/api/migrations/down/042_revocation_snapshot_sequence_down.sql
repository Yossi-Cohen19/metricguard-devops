-- Migration 042 establishes a durable monotonic security floor. Removing its
-- sequence, singleton state, or triggers would let a later re-apply restart the
-- signed revocation generation at 1 and make stale snapshots appear current.
--
-- Binary rollback remains supported: pre-042 writers omit `sequence`, and the
-- forward-compatible BEFORE INSERT trigger fills it. Roll back only the API
-- binary and leave schema 042 installed.

DO $$
BEGIN
    RAISE EXCEPTION USING
        ERRCODE = 'feature_not_supported',
        MESSAGE = 'migration 042 is irreversible after activation',
        DETAIL = 'revocation snapshot generation and sequence state must remain installed to preserve the monotonic security floor',
        HINT = 'roll back the API binary only; leave schema migration 042 installed';
END
$$;
