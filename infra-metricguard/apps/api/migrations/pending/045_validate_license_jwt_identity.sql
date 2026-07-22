-- 045_validate_license_jwt_identity.sql
--
-- NOT auto-applied. Apply only after all pre-044 writers are permanently
-- drained and the signer/decryption-key-aware startup verifier has checked
-- EVERY non-null jwt_token_enc in the target environment. Checking only rows
-- whose jwt_jti is NULL is insufficient: an old writer can rotate ciphertext
-- while leaving a previously backfilled JTI untouched.
--
-- Mandatory read-only closure preflight:
--
--   SELECT org_id
--     FROM licenses
--    WHERE (jwt_token_enc IS NULL) <> (jwt_jti IS NULL);
--
-- This query must return ZERO rows in production and staging. For every row
-- with jwt_token_enc IS NOT NULL, the backfill must decrypt the ciphertext,
-- verify its signature/subject with the issuing signer, compare it with the
-- persisted identity, and repair any mismatch from the signed canonical JTI.
-- Do not invent a JTI and do not derive one from unverified JWT bytes. Capture
-- successful verifier evidence after the old writers are drained. A signer or
-- encryption-key rotation must therefore close this migration under the
-- predecessor read keys before those keys are retired.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.licenses
        WHERE (jwt_token_enc IS NULL) <> (jwt_jti IS NULL)
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'check_violation',
            MESSAGE = 'license JWT ciphertext/JTI backfill is incomplete',
            DETAIL = 'every non-null jwt_token_enc must have its signature-verified canonical jwt_jti before closure';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'licenses_jwt_identity_pair'
          AND conrelid = 'public.licenses'::regclass
    ) THEN
        ALTER TABLE public.licenses
            ADD CONSTRAINT licenses_jwt_identity_pair
            CHECK ((jwt_token_enc IS NULL) = (jwt_jti IS NULL))
            NOT VALID;
    END IF;
END
$$;

ALTER TABLE public.licenses
    VALIDATE CONSTRAINT licenses_jwt_identity_pair;

-- After closure, any ciphertext mutation must carry a new signature-covered
-- JTI in the same UPDATE, and vice versa. This rejects a stale pre-044 writer
-- that knows only jwt_token_enc, even though both columns would remain
-- non-null and therefore pass the structural pair CHECK. Supported rotations
-- always mint a fresh token/JTI; re-encryption tooling must do the same.
CREATE OR REPLACE FUNCTION public.enforce_license_jwt_identity_rotation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    ciphertext_changed BOOLEAN;
    identity_changed   BOOLEAN;
BEGIN
    ciphertext_changed := NEW.jwt_token_enc IS DISTINCT FROM OLD.jwt_token_enc;
    identity_changed := NEW.jwt_jti IS DISTINCT FROM OLD.jwt_jti;
    IF ciphertext_changed <> identity_changed THEN
        RAISE EXCEPTION USING
            ERRCODE = 'check_violation',
            MESSAGE = 'license JWT ciphertext and canonical JTI must change together';
    END IF;
    RETURN NEW;
END
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgname = 'licenses_jwt_identity_rotation_guard'
          AND tgrelid = 'public.licenses'::regclass
          AND NOT tgisinternal
    ) THEN
        CREATE TRIGGER licenses_jwt_identity_rotation_guard
        BEFORE UPDATE OF jwt_token_enc, jwt_jti ON public.licenses
        FOR EACH ROW
        EXECUTE FUNCTION public.enforce_license_jwt_identity_rotation();
    END IF;
END
$$;
