package handler

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

const revocationGapMissingPersistedJTI = "missing_persisted_jti"

// revokePersistedLicenseJWTOrRecordGap publishes one predecessor tombstone
// from the independently persisted licenses.jwt_jti identity. The caller must
// already hold the corresponding licenses row lock, preserving the project
// lock order (licenses -> revocation singleton).
//
// Pre-044 rows may have ciphertext but no persisted identity. Access reduction
// must remain monotonic in that case: record a durable, secret-free operator
// gap in the same transaction and let the caller commit the reduction. Never
// parse an unverified JWT or fabricate an identity to make the gap disappear.
func revokePersistedLicenseJWTOrRecordGap(
	ctx context.Context,
	tx pgx.Tx,
	orgID string,
	jwtJTI string,
	jwtTokenPresent bool,
	operation string,
) (gapRecorded bool, err error) {
	if jwtJTI == "" {
		if !jwtTokenPresent {
			return false, nil
		}
		tag, err := tx.Exec(ctx, `
			INSERT INTO license_revocation_gaps (
				org_id, operation, reason_code
			) VALUES ($1, $2, $3)
			ON CONFLICT (org_id, operation, reason_code) DO UPDATE
			SET last_seen_at = NOW(),
			    occurrence_count = license_revocation_gaps.occurrence_count + 1,
			    resolved_at = NULL,
			    resolution = NULL`,
			orgID, operation, revocationGapMissingPersistedJTI,
		)
		if err != nil {
			return false, fmt.Errorf("record license revocation gap: %w", err)
		}
		if tag.RowsAffected() != 1 {
			return false, errors.New("record license revocation gap: unexpected row count")
		}
		return true, nil
	}

	var existingOrgID string
	err = tx.QueryRow(ctx,
		`SELECT org_id FROM revoked_jwts WHERE jti = $1`, jwtJTI,
	).Scan(&existingOrgID)
	switch {
	case err == nil:
		if existingOrgID != orgID {
			return false, errors.New("persisted license JTI is already revoked for another org")
		}
		return false, nil
	case !errors.Is(err, pgx.ErrNoRows):
		return false, fmt.Errorf("read predecessor revocation: %w", err)
	}

	tag, err := tx.Exec(ctx,
		`INSERT INTO revoked_jwts (jti, org_id, reason) VALUES ($1, $2, $3)`,
		jwtJTI, orgID, operation,
	)
	if err != nil {
		return false, fmt.Errorf("revoke persisted license JTI: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return false, errors.New("revoke persisted license JTI: unexpected row count")
	}
	return false, nil
}
