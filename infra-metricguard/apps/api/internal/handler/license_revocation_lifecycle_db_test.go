package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
)

type lifecycleHTTPResult struct {
	Status    int
	Token     string
	Tier      string
	ExpiresAt int64
	Body      string
}

func callLifecycleRefresh(h *LicenseHandler, rawKey string) lifecycleHTTPResult {
	body, _ := json.Marshal(map[string]string{"license_key": rawKey})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/license/refresh", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	h.Refresh(rec, req)
	var payload struct {
		Token     string `json:"token"`
		Tier      string `json:"tier"`
		ExpiresAt int64  `json:"expires_at"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &payload)
	return lifecycleHTTPResult{
		Status: rec.Code, Token: payload.Token, Tier: payload.Tier,
		ExpiresAt: payload.ExpiresAt, Body: rec.Body.String(),
	}
}

func callLifecycleAdmin(
	router http.Handler, path string, payload map[string]any,
) lifecycleHTTPResult {
	body, _ := json.Marshal(payload)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
	req.Header.Set("X-Admin-User-ID", "user_lifecycle_test")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return lifecycleHTTPResult{Status: rec.Code, Body: rec.Body.String()}
}

func cleanupLifecycleOrg(t *testing.T, pool *pgxpool.Pool, orgID string) {
	t.Helper()
	cleanup := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM license_revocation_gaps WHERE org_id = $1`, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM revoked_jwts WHERE org_id = $1`, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgID)
	}
	cleanup()
	t.Cleanup(cleanup)
}

func seedLifecycleLicense(
	t *testing.T,
	pool *pgxpool.Pool,
	signer *license.Signer,
	cr *crypto.Crypto,
	orgID, rawKey string,
	tier license.Tier,
	validFor time.Duration,
	paymentStatus string,
	graceUntil *time.Time,
) (token, jti string, encrypted []byte) {
	t.Helper()
	if paymentStatus == "" {
		paymentStatus = "active"
	}
	cleanupLifecycleOrg(t, pool, orgID)
	ctx := context.Background()
	if _, err := pool.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID,
	); err != nil {
		t.Fatalf("seed org %s: %v", orgID, err)
	}
	token, signedJTI, tokenExpiry, err := signer.SignLicenseJWTWithJTI(orgID, tier, validFor)
	if err != nil {
		t.Fatalf("sign seed token for %s: %v", orgID, err)
	}
	claims, err := signer.VerifyStoredLicenseJWT(token, orgID)
	if err != nil {
		t.Fatalf("verify seed token for %s: %v", orgID, err)
	}
	encrypted, err = encodeJWT(cr, token)
	if err != nil {
		t.Fatalf("encrypt seed token for %s: %v", orgID, err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO licenses (
			key_hash, org_id, tier, expires_at, active, payment_status,
			grace_until, jwt_token_enc, jwt_jti, jwt_expires_at
		) VALUES ($1, $2, $3, NOW() + INTERVAL '30 days', TRUE, $4, $5, $6, $7, $8)
	`, license.HashKey(rawKey), orgID, string(tier), paymentStatus, graceUntil, encrypted, signedJTI, tokenExpiry); err != nil {
		t.Fatalf("seed license for %s: %v", orgID, err)
	}
	return token, claims.JTI, encrypted
}

func lifecycleGeneration(t *testing.T, pool *pgxpool.Pool) int64 {
	t.Helper()
	var generation int64
	if err := pool.QueryRow(context.Background(),
		`SELECT generation FROM revocation_snapshot_state WHERE singleton = TRUE`,
	).Scan(&generation); err != nil {
		t.Fatalf("read revocation generation: %v", err)
	}
	return generation
}

func storedLifecycleToken(
	t *testing.T, pool *pgxpool.Pool, cr *crypto.Crypto, orgID string,
) string {
	t.Helper()
	var encrypted []byte
	if err := pool.QueryRow(context.Background(),
		`SELECT jwt_token_enc FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&encrypted); err != nil {
		t.Fatalf("read stored token for %s: %v", orgID, err)
	}
	token, err := decodeJWT(cr, encrypted)
	if err != nil {
		t.Fatalf("decrypt stored token for %s: %v", orgID, err)
	}
	return token
}

func TestRefreshReusesHealthyStoredTokenWithoutAdvancingGeneration_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)
	h := NewLicenseHandler(pool, log, signer, nil, cr)

	const (
		orgID  = "org_refresh_reuse_lifecycle"
		rawKey = "mg_credits_refresh_reuse_lifecycle"
	)
	storedToken, _, storedEncrypted := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierCredits,
		30*24*time.Hour, "active", nil,
	)
	beforeGeneration := lifecycleGeneration(t, pool)

	const callers = 4
	start := make(chan struct{})
	results := make(chan lifecycleHTTPResult, callers)
	for range callers {
		go func() {
			<-start
			results <- callLifecycleRefresh(h, rawKey)
		}()
	}
	close(start)
	for range callers {
		result := <-results
		if result.Status != http.StatusOK || result.Token != storedToken || result.Tier != "credits" {
			t.Fatalf("healthy refresh = status %d token_match=%v tier=%q body=%s",
				result.Status, result.Token == storedToken, result.Tier, result.Body)
		}
	}

	var afterEncrypted []byte
	var revocations int
	if err := pool.QueryRow(context.Background(),
		`SELECT jwt_token_enc FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&afterEncrypted); err != nil {
		t.Fatalf("read reused ciphertext: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&revocations); err != nil {
		t.Fatalf("count reuse revocations: %v", err)
	}
	if !bytes.Equal(afterEncrypted, storedEncrypted) || revocations != 0 {
		t.Fatalf("healthy refresh mutated storage: ciphertext_equal=%v revocations=%d",
			bytes.Equal(afterEncrypted, storedEncrypted), revocations)
	}
	if afterGeneration := lifecycleGeneration(t, pool); afterGeneration != beforeGeneration {
		t.Fatalf("healthy refresh advanced generation %d -> %d", beforeGeneration, afterGeneration)
	}
}

func TestRefreshNearExpiryConcurrentExactlyOneRotation_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)
	h := NewLicenseHandler(pool, log, signer, nil, cr)

	const (
		orgID  = "org_refresh_renew_lifecycle"
		rawKey = "mg_ent_refresh_renew_lifecycle"
	)
	oldToken, oldJTI, _ := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierEnterprise,
		6*24*time.Hour, "active", nil,
	)
	beforeGeneration := lifecycleGeneration(t, pool)

	const callers = 4
	start := make(chan struct{})
	results := make(chan lifecycleHTTPResult, callers)
	for range callers {
		go func() {
			<-start
			results <- callLifecycleRefresh(h, rawKey)
		}()
	}
	close(start)
	var rotatedToken string
	for range callers {
		result := <-results
		if result.Status != http.StatusOK || result.Token == "" || result.Token == oldToken {
			t.Fatalf("near-expiry refresh = status %d token_rotated=%v body=%s",
				result.Status, result.Token != "" && result.Token != oldToken, result.Body)
		}
		if rotatedToken == "" {
			rotatedToken = result.Token
		} else if result.Token != rotatedToken {
			t.Fatal("concurrent near-expiry refreshes returned divergent tokens")
		}
	}

	var reason string
	var revocations int
	if err := pool.QueryRow(context.Background(),
		`SELECT reason FROM revoked_jwts WHERE jti = $1`, oldJTI,
	).Scan(&reason); err != nil {
		t.Fatalf("read renewal tombstone: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&revocations); err != nil {
		t.Fatalf("count renewal tombstones: %v", err)
	}
	if reason != "license_refresh_renewal" || revocations != 1 {
		t.Fatalf("renewal reason/count = %q/%d", reason, revocations)
	}
	if got := storedLifecycleToken(t, pool, cr, orgID); got != rotatedToken {
		t.Fatal("returned renewal token is not the persisted token")
	}
	afterRotationGeneration := lifecycleGeneration(t, pool)
	if afterRotationGeneration <= beforeGeneration {
		t.Fatalf("renewal did not advance generation %d -> %d",
			beforeGeneration, afterRotationGeneration)
	}
	repeat := callLifecycleRefresh(h, rawKey)
	if repeat.Status != http.StatusOK || repeat.Token != rotatedToken {
		t.Fatalf("post-renewal reuse = status %d same_token=%v body=%s",
			repeat.Status, repeat.Token == rotatedToken, repeat.Body)
	}
	if got := lifecycleGeneration(t, pool); got != afterRotationGeneration {
		t.Fatalf("post-renewal reuse advanced generation %d -> %d", afterRotationGeneration, got)
	}
}

func TestRefreshEffectiveDowngradeUsesDistinctRevocationReason_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)
	h := NewLicenseHandler(pool, log, signer, nil, cr)

	const (
		orgID  = "org_refresh_effective_downgrade"
		rawKey = "mg_ent_refresh_effective_downgrade"
	)
	graceUntil := time.Now().UTC().Add(-time.Hour)
	oldToken, oldJTI, _ := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierEnterprise,
		30*24*time.Hour, "canceled", &graceUntil,
	)
	result := callLifecycleRefresh(h, rawKey)
	if result.Status != http.StatusOK || result.Tier != "credits" || result.Token == oldToken {
		t.Fatalf("effective downgrade refresh = status %d tier=%q rotated=%v body=%s",
			result.Status, result.Tier, result.Token != oldToken, result.Body)
	}
	var reason string
	if err := pool.QueryRow(context.Background(),
		`SELECT reason FROM revoked_jwts WHERE jti = $1`, oldJTI,
	).Scan(&reason); err != nil {
		t.Fatalf("read effective-downgrade tombstone: %v", err)
	}
	if reason != "license_refresh_effective_downgrade" {
		t.Fatalf("effective-downgrade reason = %q", reason)
	}
	generation := lifecycleGeneration(t, pool)
	repeat := callLifecycleRefresh(h, rawKey)
	if repeat.Status != http.StatusOK || repeat.Token != result.Token || repeat.Tier != "credits" {
		t.Fatalf("downgraded token was not reused: %+v", repeat)
	}
	if got := lifecycleGeneration(t, pool); got != generation {
		t.Fatalf("downgrade reuse advanced generation %d -> %d", generation, got)
	}
}

func TestSetOrgActiveRevokesAtomicallyReplaysAndReenableRefreshes_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)
	licenseHandler := NewLicenseHandler(pool, log, signer, nil, cr)
	adminHandler := NewAdminHandler(pool, log)
	adminHandler.signer = signer
	adminHandler.cr = cr
	router := adminMutationRouter(adminHandler)

	const (
		orgID  = "org_deactivate_lifecycle"
		rawKey = "mg_ent_deactivate_lifecycle"
	)
	oldToken, oldJTI, _ := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierEnterprise,
		30*24*time.Hour, "active", nil,
	)

	// Refresh-before-deactivate returns the stable current token.
	beforeDisableRefresh := callLifecycleRefresh(licenseHandler, rawKey)
	if beforeDisableRefresh.Status != http.StatusOK || beforeDisableRefresh.Token != oldToken {
		t.Fatalf("pre-disable refresh did not reuse stored token: %+v", beforeDisableRefresh)
	}
	beforeGeneration := lifecycleGeneration(t, pool)
	path := "/api/v1/admin/orgs/" + orgID + "/set-active"
	disablePayload := map[string]any{
		"action_id": "deactivate-lifecycle-action", "reason": "security response", "active": false,
	}
	disable := callLifecycleAdmin(router, path, disablePayload)
	if disable.Status != http.StatusOK {
		t.Fatalf("deactivate status=%d body=%s", disable.Status, disable.Body)
	}

	var (
		active     bool
		reason     string
		auditCount int
	)
	if err := pool.QueryRow(context.Background(),
		`SELECT active FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&active); err != nil {
		t.Fatalf("read deactivated license: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT reason FROM revoked_jwts WHERE jti = $1`, oldJTI,
	).Scan(&reason); err != nil {
		t.Fatalf("read deactivation tombstone: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`,
		"deactivate-lifecycle-action",
	).Scan(&auditCount); err != nil {
		t.Fatalf("count deactivation audit: %v", err)
	}
	if active || reason != "admin_deactivated" || auditCount != 1 {
		t.Fatalf("deactivation state active=%v reason=%q audit_count=%d", active, reason, auditCount)
	}
	afterDisableGeneration := lifecycleGeneration(t, pool)
	if afterDisableGeneration <= beforeGeneration {
		t.Fatalf("deactivation did not advance generation %d -> %d",
			beforeGeneration, afterDisableGeneration)
	}

	// Deactivate-before-refresh fails closed and returns no token.
	whileInactive := callLifecycleRefresh(licenseHandler, rawKey)
	if whileInactive.Status != http.StatusForbidden || whileInactive.Token != "" {
		t.Fatalf("inactive refresh status=%d token_present=%v body=%s",
			whileInactive.Status, whileInactive.Token != "", whileInactive.Body)
	}

	replay := callLifecycleAdmin(router, path, disablePayload)
	if replay.Status != http.StatusOK {
		t.Fatalf("deactivation replay status=%d body=%s", replay.Status, replay.Body)
	}
	if got := lifecycleGeneration(t, pool); got != afterDisableGeneration {
		t.Fatalf("deactivation replay advanced generation %d -> %d", afterDisableGeneration, got)
	}

	reenable := callLifecycleAdmin(router, path, map[string]any{
		"action_id": "reenable-lifecycle-action", "reason": "incident resolved", "active": true,
	})
	if reenable.Status != http.StatusOK {
		t.Fatalf("re-enable status=%d body=%s", reenable.Status, reenable.Body)
	}
	var tombstones int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revoked_jwts WHERE jti = $1`, oldJTI,
	).Scan(&tombstones); err != nil {
		t.Fatalf("count preserved tombstone: %v", err)
	}
	if tombstones != 1 {
		t.Fatalf("re-enable changed tombstone count to %d", tombstones)
	}

	refreshed := callLifecycleRefresh(licenseHandler, rawKey)
	if refreshed.Status != http.StatusOK || refreshed.Token == "" || refreshed.Token == oldToken {
		t.Fatalf("re-enabled refresh status=%d rotated=%v body=%s",
			refreshed.Status, refreshed.Token != "" && refreshed.Token != oldToken, refreshed.Body)
	}
	newClaims, err := signer.VerifyStoredLicenseJWT(refreshed.Token, orgID)
	if err != nil {
		t.Fatalf("verify re-enabled token: %v", err)
	}
	var newRevoked bool
	if err := pool.QueryRow(context.Background(),
		`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`, newClaims.JTI,
	).Scan(&newRevoked); err != nil {
		t.Fatalf("check re-enabled token tombstone: %v", err)
	}
	if newRevoked {
		t.Fatal("fresh token after re-enable is already revoked")
	}
	if got := lifecycleGeneration(t, pool); got != afterDisableGeneration {
		t.Fatalf("already-revoked refresh advanced generation %d -> %d", afterDisableGeneration, got)
	}
}

func TestCorruptStoredJWTRefreshesAndDeactivatesFromPersistedJTI_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)
	licenseHandler := NewLicenseHandler(pool, log, signer, nil, cr)
	adminHandler := NewAdminHandler(pool, log)
	adminHandler.signer = signer
	adminHandler.cr = cr
	router := adminMutationRouter(adminHandler)

	const (
		orgID  = "org_malformed_stored_lifecycle"
		rawKey = "mg_ent_malformed_stored_lifecycle"
	)
	_, oldJTI, originalEncrypted := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierEnterprise,
		30*24*time.Hour, "active", nil,
	)
	malformedEncrypted, err := encodeJWT(cr, "not.a.signed-license-token")
	if err != nil {
		t.Fatalf("encrypt malformed token: %v", err)
	}
	if _, err := pool.Exec(context.Background(),
		`UPDATE licenses SET jwt_token_enc = $1 WHERE org_id = $2`,
		malformedEncrypted, orgID,
	); err != nil {
		t.Fatalf("seed malformed stored token: %v", err)
	}
	beforeGeneration := lifecycleGeneration(t, pool)

	refresh := callLifecycleRefresh(licenseHandler, rawKey)
	if refresh.Status != http.StatusOK || refresh.Token == "" {
		t.Fatalf("corrupt predecessor refresh status=%d token_present=%v body=%s",
			refresh.Status, refresh.Token != "", refresh.Body)
	}
	newClaims, err := signer.VerifyStoredLicenseJWT(refresh.Token, orgID)
	if err != nil {
		t.Fatalf("verify rotated refresh token: %v", err)
	}
	disable := callLifecycleAdmin(
		router,
		"/api/v1/admin/orgs/"+orgID+"/set-active",
		map[string]any{
			"action_id": "corrupt-deactivate-action", "reason": "test monotonic reduction", "active": false,
		},
	)
	if disable.Status != http.StatusOK {
		t.Fatalf("corrupt predecessor deactivation status=%d body=%s", disable.Status, disable.Body)
	}

	var (
		active      bool
		storedEnc   []byte
		auditCount  int
		revocations int
	)
	if err := pool.QueryRow(context.Background(),
		`SELECT active, jwt_token_enc FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&active, &storedEnc); err != nil {
		t.Fatalf("read malformed rollback state: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`,
		"corrupt-deactivate-action",
	).Scan(&auditCount); err != nil {
		t.Fatalf("count rolled-back audit: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&revocations); err != nil {
		t.Fatalf("count malformed revocations: %v", err)
	}
	var gapCount int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM license_revocation_gaps WHERE org_id = $1`, orgID,
	).Scan(&gapCount); err != nil {
		t.Fatalf("count corrupt predecessor gaps: %v", err)
	}
	if active || bytes.Equal(storedEnc, malformedEncrypted) || auditCount != 1 || revocations != 2 || gapCount != 0 {
		t.Fatalf("corrupt predecessor lifecycle mismatch: active=%v ciphertext_rotated=%v audit=%d revocations=%d gaps=%d",
			active, !bytes.Equal(storedEnc, malformedEncrypted), auditCount, revocations, gapCount)
	}
	if bytes.Equal(storedEnc, originalEncrypted) {
		t.Fatal("refresh restored the original ciphertext instead of issuing a new JWT")
	}
	for jti, wantReason := range map[string]string{
		oldJTI:        "license_refresh_renewal",
		newClaims.JTI: "admin_deactivated",
	} {
		var reason string
		var count int
		if err := pool.QueryRow(context.Background(),
			`SELECT MIN(reason), COUNT(*) FROM revoked_jwts WHERE jti = $1`, jti,
		).Scan(&reason, &count); err != nil {
			t.Fatalf("read exact predecessor tombstone %s: %v", jti, err)
		}
		if count != 1 || reason != wantReason {
			t.Fatalf("predecessor %s tombstones=%d reason=%q, want 1/%q", jti, count, reason, wantReason)
		}
	}
	if got := lifecycleGeneration(t, pool); got != beforeGeneration+2 {
		t.Fatalf("corrupt predecessor operations generation=%d, want %d", got, beforeGeneration+2)
	}
}

func TestLegacyMissingJWTJTIStillDeactivatesAndRecordsGap_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)
	adminHandler := NewAdminHandler(pool, log)
	adminHandler.signer = signer
	adminHandler.cr = cr
	router := adminMutationRouter(adminHandler)

	const (
		orgID  = "org_legacy_missing_jti_deactivate"
		rawKey = "mg_ent_legacy_missing_jti_deactivate"
	)
	seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierEnterprise,
		30*24*time.Hour, "active", nil,
	)
	malformedEncrypted, err := encodeJWT(cr, "not.a.signed-license-token")
	if err != nil {
		t.Fatalf("encrypt malformed token: %v", err)
	}
	if _, err := pool.Exec(context.Background(),
		`UPDATE licenses SET jwt_token_enc = $1, jwt_jti = NULL WHERE org_id = $2`,
		malformedEncrypted, orgID,
	); err != nil {
		t.Fatalf("seed pre-044 missing identity: %v", err)
	}
	beforeGeneration := lifecycleGeneration(t, pool)

	disable := callLifecycleAdmin(
		router,
		"/api/v1/admin/orgs/"+orgID+"/set-active",
		map[string]any{
			"action_id": "legacy-gap-deactivate-action", "reason": "emergency reduction", "active": false,
		},
	)
	if disable.Status != http.StatusOK {
		t.Fatalf("legacy missing-jti deactivation status=%d body=%s", disable.Status, disable.Body)
	}

	var active bool
	var auditCount, revocations, gapCount int
	var occurrenceCount int64
	var reasonCode string
	if err := pool.QueryRow(context.Background(),
		`SELECT active FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&active); err != nil {
		t.Fatalf("read deactivated legacy license: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM admin_audit_log WHERE action_id = 'legacy-gap-deactivate-action'`,
	).Scan(&auditCount); err != nil {
		t.Fatalf("count committed audit: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revoked_jwts WHERE org_id = $1`, orgID,
	).Scan(&revocations); err != nil {
		t.Fatalf("count legacy revocations: %v", err)
	}
	if err := pool.QueryRow(context.Background(), `
		SELECT COUNT(*), MIN(reason_code), MIN(occurrence_count)
		FROM license_revocation_gaps
		WHERE org_id = $1 AND operation = 'admin_deactivated' AND resolved_at IS NULL`,
		orgID,
	).Scan(&gapCount, &reasonCode, &occurrenceCount); err != nil {
		t.Fatalf("read operator-visible gap: %v", err)
	}
	if active || auditCount != 1 || revocations != 0 || gapCount != 1 ||
		reasonCode != revocationGapMissingPersistedJTI || occurrenceCount != 1 {
		t.Fatalf("legacy reduction state: active=%v audit=%d revocations=%d gaps=%d reason=%q occurrences=%d",
			active, auditCount, revocations, gapCount, reasonCode, occurrenceCount)
	}
	if got := lifecycleGeneration(t, pool); got != beforeGeneration {
		t.Fatalf("gap-only access reduction advanced generation %d -> %d", beforeGeneration, got)
	}
}

func TestSignerRotationDoesNotBlockDeactivation_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	predecessorSigner, cr, log := graceTestDeps(t)
	currentSigner, err := license.GenerateDevSigner(log)
	if err != nil {
		t.Fatalf("generate rotated signer: %v", err)
	}
	adminHandler := NewAdminHandler(pool, log)
	adminHandler.signer = currentSigner
	adminHandler.cr = cr
	router := adminMutationRouter(adminHandler)

	const (
		orgID  = "org_signer_rotation_deactivate"
		rawKey = "mg_ent_signer_rotation_deactivate"
	)
	_, predecessorJTI, _ := seedLifecycleLicense(
		t, pool, predecessorSigner, cr, orgID, rawKey, license.TierEnterprise,
		30*24*time.Hour, "active", nil,
	)
	disable := callLifecycleAdmin(
		router,
		"/api/v1/admin/orgs/"+orgID+"/set-active",
		map[string]any{
			"action_id": "signer-rotation-deactivate", "reason": "rotate signer safely", "active": false,
		},
	)
	if disable.Status != http.StatusOK {
		t.Fatalf("signer-rotation deactivation status=%d body=%s", disable.Status, disable.Body)
	}

	var active bool
	var tombstones, gaps int
	if err := pool.QueryRow(context.Background(),
		`SELECT active FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&active); err != nil {
		t.Fatalf("read signer-rotation license: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revoked_jwts
		 WHERE org_id = $1 AND jti = $2 AND reason = 'admin_deactivated'`,
		orgID, predecessorJTI,
	).Scan(&tombstones); err != nil {
		t.Fatalf("count signer-rotation tombstones: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM license_revocation_gaps WHERE org_id = $1`, orgID,
	).Scan(&gaps); err != nil {
		t.Fatalf("count signer-rotation gaps: %v", err)
	}
	if active || tombstones != 1 || gaps != 0 {
		t.Fatalf("signer-rotation reduction: active=%v tombstones=%d gaps=%d", active, tombstones, gaps)
	}
}

type compensatingAdminClerk struct {
	mu          sync.Mutex
	public      map[string]any
	private     map[string]any
	failFirst   bool
	updateCalls int
}

func cloneMetadataMap(source map[string]any) map[string]any {
	cloned := make(map[string]any, len(source))
	for key, value := range source {
		cloned[key] = value
	}
	return cloned
}

func (f *compensatingAdminClerk) GetOrgMetadata(string) (integration.OrgMetadata, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return integration.OrgMetadata{
		PublicMetadata:  cloneMetadataMap(f.public),
		PrivateMetadata: cloneMetadataMap(f.private),
	}, nil
}

func (f *compensatingAdminClerk) UpdateOrgOnUpgrade(_, tier, stripeCustomerID, licenseKey string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.public == nil {
		f.public = map[string]any{}
	}
	if f.private == nil {
		f.private = map[string]any{}
	}
	f.updateCalls++
	f.public["tier"] = tier
	f.public["stripe_customer_id"] = stripeCustomerID
	f.public["metricguard_license_key"] = nil
	f.public["metricguard_license_provisioned"] = licenseKey != ""
	f.private["metricguard_license_key"] = licenseKey
	if f.failFirst && f.updateCalls == 1 {
		// Model an outcome-ambiguous transport error: Clerk applied the PATCH,
		// but the response was lost before the caller observed success.
		return errors.New("simulated post-apply transport failure")
	}
	return nil
}

func (f *compensatingAdminClerk) UpdateOrgLicenseKey(_ string, licenseKey string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.public == nil {
		f.public = map[string]any{}
	}
	if f.private == nil {
		f.private = map[string]any{}
	}
	f.public["metricguard_license_key"] = nil
	f.public["metricguard_license_provisioned"] = licenseKey != ""
	f.private["metricguard_license_key"] = licenseKey
	return nil
}

func (f *compensatingAdminClerk) snapshot() (map[string]any, map[string]any, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return cloneMetadataMap(f.public), cloneMetadataMap(f.private), f.updateCalls
}

func assertGrantCompensationState(
	t *testing.T,
	pool *pgxpool.Pool,
	cr *crypto.Crypto,
	clerk *compensatingAdminClerk,
	orgID, rawKey, oldToken, actionID string,
) {
	t.Helper()
	var (
		tier       string
		keyHash    []byte
		auditCount int
	)
	if err := pool.QueryRow(context.Background(),
		`SELECT tier, key_hash FROM licenses WHERE org_id = $1`, orgID,
	).Scan(&tier, &keyHash); err != nil {
		t.Fatalf("read compensated license: %v", err)
	}
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM admin_audit_log WHERE action_id = $1`, actionID,
	).Scan(&auditCount); err != nil {
		t.Fatalf("count compensated audit row: %v", err)
	}
	if tier != "credits" || !bytes.Equal(keyHash, license.HashKey(rawKey)) || auditCount != 0 {
		t.Fatalf("DB compensation tier=%q key_match=%v audit=%d",
			tier, bytes.Equal(keyHash, license.HashKey(rawKey)), auditCount)
	}
	if got := storedLifecycleToken(t, pool, cr, orgID); got != oldToken {
		t.Fatal("DB rollback did not restore predecessor JWT")
	}
	public, private, updateCalls := clerk.snapshot()
	if private["metricguard_license_key"] != rawKey || public["metricguard_license_key"] != nil ||
		public["tier"] != "credits" || updateCalls != 2 {
		t.Fatalf("Clerk compensation public=%v private_key_restored=%v calls=%d",
			public, private["metricguard_license_key"] == rawKey, updateCalls)
	}
}

func TestAdminGrantAmbiguousClerkFailureRestoresLegacyKeyAfterRollback_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)

	const (
		orgID    = "org_admin_ambiguous_clerk"
		rawKey   = "mg_credits_admin_ambiguous_clerk"
		actionID = "admin-ambiguous-clerk-action"
	)
	oldToken, oldJTI, _ := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierCredits,
		30*24*time.Hour, "active", nil,
	)
	clerk := &compensatingAdminClerk{
		public: map[string]any{
			"tier": "credits", "stripe_customer_id": "",
			"metricguard_license_key": rawKey,
		},
		// Mixed legacy state: the private value is stale, while the legacy
		// public value is the sole raw key bound to the locked DB hash.
		private: map[string]any{
			"metricguard_license_key": "mg_credits_stale_private_value",
		},
		failFirst: true,
	}
	h := NewAdminHandler(pool, log)
	h.clerk, h.signer, h.cr = clerk, signer, cr
	beforeGeneration := lifecycleGeneration(t, pool)

	result := callLifecycleAdmin(
		adminMutationRouter(h),
		"/api/v1/admin/orgs/"+orgID+"/grant-license",
		map[string]any{
			"action_id": actionID, "reason": "ambiguous Clerk failure proof", "tier": "enterprise",
		},
	)
	if result.Status != http.StatusBadGateway {
		t.Fatalf("ambiguous Clerk grant status=%d body=%s", result.Status, result.Body)
	}
	assertGrantCompensationState(t, pool, cr, clerk, orgID, rawKey, oldToken, actionID)
	var revoked bool
	if err := pool.QueryRow(context.Background(),
		`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`, oldJTI,
	).Scan(&revoked); err != nil {
		t.Fatalf("check ambiguous-failure revocation: %v", err)
	}
	if revoked {
		t.Fatal("ambiguous Clerk failure committed predecessor revocation")
	}
	if got := lifecycleGeneration(t, pool); got != beforeGeneration {
		t.Fatalf("ambiguous Clerk failure advanced generation %d -> %d", beforeGeneration, got)
	}
}

func TestAdminGrantRevocationFailureRestoresLegacyKeyAfterRollback_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)

	const (
		orgID    = "org_admin_revocation_failure"
		rawKey   = "mg_credits_admin_revocation_failure"
		actionID = "admin-revocation-failure-action"
	)
	oldToken, oldJTI, _ := seedLifecycleLicense(
		t, pool, signer, cr, orgID, rawKey, license.TierCredits,
		30*24*time.Hour, "active", nil,
	)
	// Fail after the real sequence/generation triggers have run. PostgreSQL
	// rolls those trigger effects back with the license update, leaving the
	// handler to release every DB lock before restoring Clerk.
	if _, err := pool.Exec(context.Background(), `
		DROP TRIGGER IF EXISTS zz_fail_admin_revocation_for_test ON revoked_jwts;
		CREATE OR REPLACE FUNCTION public.mg_fail_admin_revocation_for_test()
		RETURNS TRIGGER LANGUAGE plpgsql AS $$
		BEGIN
			IF NEW.org_id = 'org_admin_revocation_failure' THEN
				RAISE EXCEPTION 'simulated revocation persistence failure';
			END IF;
			RETURN NEW;
		END
		$$;
		CREATE TRIGGER zz_fail_admin_revocation_for_test
		AFTER INSERT ON revoked_jwts
		FOR EACH ROW EXECUTE FUNCTION public.mg_fail_admin_revocation_for_test();
	`); err != nil {
		t.Fatalf("install revocation failure trigger: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `
			DROP TRIGGER IF EXISTS zz_fail_admin_revocation_for_test ON revoked_jwts;
			DROP FUNCTION IF EXISTS public.mg_fail_admin_revocation_for_test();
		`)
	})

	clerk := &compensatingAdminClerk{
		public: map[string]any{
			"tier": "credits", "stripe_customer_id": "",
			"metricguard_license_key": rawKey,
		},
		private: map[string]any{},
	}
	h := NewAdminHandler(pool, log)
	h.clerk, h.signer, h.cr = clerk, signer, cr
	beforeGeneration := lifecycleGeneration(t, pool)

	result := callLifecycleAdmin(
		adminMutationRouter(h),
		"/api/v1/admin/orgs/"+orgID+"/grant-license",
		map[string]any{
			"action_id": actionID, "reason": "revocation failure proof", "tier": "enterprise",
		},
	)
	if result.Status != http.StatusInternalServerError {
		t.Fatalf("revocation-failure grant status=%d body=%s", result.Status, result.Body)
	}
	assertGrantCompensationState(t, pool, cr, clerk, orgID, rawKey, oldToken, actionID)
	var revoked bool
	if err := pool.QueryRow(context.Background(),
		`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`, oldJTI,
	).Scan(&revoked); err != nil {
		t.Fatalf("check failed revocation rollback: %v", err)
	}
	if revoked {
		t.Fatal("failed revocation INSERT survived transaction rollback")
	}
	if got := lifecycleGeneration(t, pool); got != beforeGeneration {
		t.Fatalf("failed revocation advanced generation %d -> %d", beforeGeneration, got)
	}
}

type blockingAdminClerk struct {
	metadata integration.OrgMetadata
	entered  chan struct{}
	release  chan struct{}
	once     sync.Once
}

func (f *blockingAdminClerk) GetOrgMetadata(string) (integration.OrgMetadata, error) {
	return f.metadata, nil
}

func (f *blockingAdminClerk) UpdateOrgOnUpgrade(_, _, _, _ string) error {
	f.once.Do(func() { close(f.entered) })
	<-f.release
	return nil
}

func (f *blockingAdminClerk) UpdateOrgLicenseKey(_, _ string) error { return nil }

func TestCrossOrgRevocationProceedsWhileAdminClerkStalls_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	signer, cr, log := graceTestDeps(t)

	const (
		grantOrg  = "org_clerk_stall_grant"
		grantKey  = "mg_credits_clerk_stall_grant"
		revokeOrg = "org_clerk_stall_revoke"
		revokeKey = "mg_credits_clerk_stall_revoke"
	)
	seedLifecycleLicense(
		t, pool, signer, cr, grantOrg, grantKey, license.TierCredits,
		30*24*time.Hour, "active", nil,
	)
	seedLifecycleLicense(
		t, pool, signer, cr, revokeOrg, revokeKey, license.TierCredits,
		30*24*time.Hour, "active", nil,
	)

	clerk := &blockingAdminClerk{
		metadata: integration.OrgMetadata{
			PublicMetadata:  map[string]any{"tier": "credits", "stripe_customer_id": ""},
			PrivateMetadata: map[string]any{"metricguard_license_key": grantKey},
		},
		entered: make(chan struct{}),
		release: make(chan struct{}),
	}
	var releaseOnce sync.Once
	releaseClerk := func() { releaseOnce.Do(func() { close(clerk.release) }) }
	t.Cleanup(releaseClerk)

	grantHandler := NewAdminHandler(pool, log)
	grantHandler.clerk = clerk
	grantHandler.signer = signer
	grantHandler.cr = cr
	grantRouter := adminMutationRouter(grantHandler)
	grantResult := make(chan lifecycleHTTPResult, 1)
	go func() {
		grantResult <- callLifecycleAdmin(
			grantRouter,
			"/api/v1/admin/orgs/"+grantOrg+"/grant-license",
			map[string]any{
				"action_id": "clerk-stall-grant-action", "reason": "concurrency proof",
				"tier": "enterprise",
			},
		)
	}()

	select {
	case <-clerk.entered:
	case <-time.After(3 * time.Second):
		releaseClerk()
		t.Fatal("admin grant never reached blocking Clerk call")
	}

	revokeHandler := NewAdminHandler(pool, log)
	revokeHandler.signer = signer
	revokeHandler.cr = cr
	revokeRouter := adminMutationRouter(revokeHandler)
	revokeResult := make(chan lifecycleHTTPResult, 1)
	go func() {
		revokeResult <- callLifecycleAdmin(
			revokeRouter,
			"/api/v1/admin/orgs/"+revokeOrg+"/set-active",
			map[string]any{
				"action_id": "clerk-stall-revoke-action", "reason": "concurrency proof",
				"active": false,
			},
		)
	}()

	var revoke lifecycleHTTPResult
	select {
	case revoke = <-revokeResult:
		// Success before release proves the stalled transaction holds only the
		// grant org's license row, not the global revocation singleton.
	case <-time.After(3 * time.Second):
		releaseClerk()
		grant := <-grantResult
		t.Fatalf("cross-org revocation blocked behind Clerk; grant result after release=%+v", grant)
	}
	if revoke.Status != http.StatusOK {
		releaseClerk()
		t.Fatalf("cross-org revocation status=%d body=%s", revoke.Status, revoke.Body)
	}

	releaseClerk()
	select {
	case grant := <-grantResult:
		if grant.Status != http.StatusOK {
			t.Fatalf("grant after Clerk release status=%d body=%s", grant.Status, grant.Body)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("grant did not finish after Clerk release")
	}
}
