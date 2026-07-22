-- 044_license_jwt_identity.sql
--
-- Persist the canonical identity of the currently encrypted connected-license
-- JWT independently from its ciphertext. Access-removal writers can then
-- revoke the predecessor without decrypting it and without retaining an old
-- signing/encryption key solely for revocation bookkeeping.
--
-- This is deliberately the compatibility half of a two-phase rollout:
-- jwt_jti remains nullable while old application pods are drained and the
-- startup backfill verifies every existing jwt_token_enc. The verifier must
-- inspect non-null identities too: an old writer can rotate ciphertext while
-- leaving a previously backfilled JTI unchanged. New binaries write
-- jwt_token_enc + jwt_jti atomically. After the required full verification and
-- zero-row preflight, apply pending/045_validate_license_jwt_identity.sql to
-- enforce the pair and joint-update invariants. Enforcing them here would make
-- an emergency UPDATE of a legacy row fail before its identity is backfilled.

ALTER TABLE public.licenses
    ADD COLUMN IF NOT EXISTS jwt_jti TEXT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'licenses_jwt_jti_canonical_uuid'
          AND conrelid = 'public.licenses'::regclass
    ) THEN
        ALTER TABLE public.licenses
            ADD CONSTRAINT licenses_jwt_jti_canonical_uuid
            CHECK (
                jwt_jti IS NULL
                OR jwt_jti ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            );
    END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_licenses_jwt_jti
    ON public.licenses (jwt_jti)
    WHERE jwt_jti IS NOT NULL;

COMMENT ON COLUMN public.licenses.jwt_jti IS
    'Canonical JTI of jwt_token_enc, persisted atomically at issuance; nullable only during the 044-to-045 legacy backfill window or when no JWT exists.';

-- An access reduction must still commit when a pre-044 row has encrypted JWT
-- bytes but no independently persisted JTI. The old token cannot be named in a
-- tombstone, so the writer records this durable, secret-free operator alert in
-- the same transaction as the reduction. It is intentionally not parent-FK
-- bound: security evidence must survive later org/license deletion.
CREATE TABLE IF NOT EXISTS public.license_revocation_gaps (
    org_id            TEXT        NOT NULL,
    operation         TEXT        NOT NULL,
    reason_code       TEXT        NOT NULL,
    first_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    occurrence_count  BIGINT      NOT NULL DEFAULT 1 CHECK (occurrence_count > 0),
    resolved_at       TIMESTAMPTZ,
    resolution        TEXT,
    PRIMARY KEY (org_id, operation, reason_code),
    CONSTRAINT license_revocation_gaps_operation_safe
        CHECK (operation ~ '^[a-z][a-z0-9_]{0,63}$'),
    CONSTRAINT license_revocation_gaps_reason_safe
        CHECK (reason_code ~ '^[a-z][a-z0-9_]{0,63}$'),
    CONSTRAINT license_revocation_gaps_resolution_pair
        CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_license_revocation_gaps_unresolved
    ON public.license_revocation_gaps (last_seen_at DESC)
    WHERE resolved_at IS NULL;

COMMENT ON TABLE public.license_revocation_gaps IS
    'Durable operator-visible evidence that an access reduction committed without a predecessor JWT tombstone; contains no JWT, key, ciphertext, or raw secret.';

REVOKE ALL ON TABLE public.license_revocation_gaps FROM PUBLIC;
REVOKE ALL ON TABLE public.license_revocation_gaps FROM metricguard_app;
