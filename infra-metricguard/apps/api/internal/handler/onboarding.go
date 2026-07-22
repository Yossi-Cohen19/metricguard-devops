package handler

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/license"
)

// Max body size for the provision endpoints. A Clerk organization.created
// webhook payload is well under 2 KiB; the 4 KiB cap leaves room for
// future metadata fields while bounding any parser-side abuse window.
// G3-15 hardened this from 64 KiB → 4 KiB.
const maxProvisionBody = 4096

// orgIDPattern enforces the Clerk organization-id format. Org IDs are
// "org_" followed by 1..32 base-32 ulid characters. Anything outside this
// shape is either a Clerk user ID (which would otherwise pollute the
// licenses table — see G3-11) or attacker-controlled text used for
// Slack-injection (G3-13) / admin-dashboard pollution (G3-14).
var orgIDPattern = regexp.MustCompile(`^org_[A-Za-z0-9]{1,32}$`)

// expectedWebhookType is the only Clerk event type that triggers
// provisioning. Anything else (user.created, organization.deleted, etc.)
// is acknowledged with 200 + "ignored" so Svix does not retry, but no
// licenses row is written.
const expectedWebhookType = "organization.created"

// neverExpiresAt is the sentinel "no time-based expiry" timestamp used
// for credits-tier licenses (G3-17). Credits are consumed per-scan and
// have no calendar lifecycle.
var neverExpiresAt = time.Date(2099, 12, 31, 23, 59, 59, 0, time.UTC)

// OnboardingHandler manages first-login provisioning.
type OnboardingHandler struct {
	db            *pgxpool.Pool
	log           *slog.Logger
	clerk         *integration.ClerkClient
	founder       *integration.FounderAlerts
	signer        *license.Signer
	cr            *crypto.Crypto // envelope crypto for jwt_token at rest (B-1)
	webhookSecret string         // Clerk Svix signing secret (whsec_…)
	internalToken string         // shared secret for /orgs/self-provision
	allowTestMode bool           // accept "org_test_…" payloads (dev / staging only)
}

// NewOnboardingHandler creates a new OnboardingHandler.
//
// webhookSecret is the Clerk Dashboard's Svix signing secret used to
// verify inbound /orgs/provision payloads (G3-01). internalToken is the
// shared secret used by the frontend Next.js proxy to authenticate calls
// to /orgs/self-provision (the fallback when the Clerk webhook didn't
// fire — G3-04). allowTestMode permits org_test_ ids and disables the
// production org_id-prefix check, used only in staging/dev (G3-12).
func NewOnboardingHandler(
	db *pgxpool.Pool, log *slog.Logger,
	clerk *integration.ClerkClient, founder *integration.FounderAlerts,
	signer *license.Signer, cr *crypto.Crypto,
	webhookSecret, internalToken string, allowTestMode bool,
) *OnboardingHandler {
	return &OnboardingHandler{
		db:            db,
		log:           log,
		clerk:         clerk,
		founder:       founder,
		signer:        signer,
		cr:            cr,
		webhookSecret: webhookSecret,
		internalToken: internalToken,
		allowTestMode: allowTestMode,
	}
}

// ProvisionOrg creates a Credits-tier license for a new organization in
// response to a signed Clerk webhook.
//
// POST /api/v1/orgs/provision
//
// Accepts ONLY the Clerk webhook envelope shape and requires a valid
// Svix signature (svix-id / svix-timestamp / svix-signature headers).
// The legacy "direct" `{"org_id":...}` body shape is no longer accepted
// here — the frontend fallback flow moved to /orgs/self-provision.
func (h *OnboardingHandler) ProvisionOrg(w http.ResponseWriter, r *http.Request) {
	body, ok := readProvisionBody(w, r)
	if !ok {
		return
	}

	// G3-01: Svix signature verification is mandatory. Refuse with 401
	// when the secret is unconfigured, headers are missing, the
	// timestamp is outside the replay window, or no signature entry
	// verifies. The body bytes used for HMAC must be identical to those
	// JSON-decoded below — read once and re-use.
	if err := integration.VerifyClerkWebhook(r.Header, body, h.webhookSecret); err != nil {
		h.log.Error("clerk webhook signature verification failed",
			"error", err,
			"remote_addr", r.RemoteAddr,
		)
		writeJSON(w, http.StatusUnauthorized, map[string]string{
			"error": "webhook signature invalid",
		})
		return
	}

	// G3-04: only the Clerk webhook envelope is accepted on this path.
	var webhook struct {
		Type string `json:"type"`
		Data struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &webhook); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid webhook payload"})
		return
	}

	// G3-11: only act on organization.created. Other event types are
	// acknowledged so Svix does not retry, but no row is written.
	if webhook.Type != expectedWebhookType {
		h.log.Debug("ignored Clerk webhook event type", "type", webhook.Type)
		writeJSON(w, http.StatusOK, map[string]string{"status": "ignored"})
		return
	}

	h.provision(w, r, webhook.Data.ID, webhook.Data.Name, "webhook")
}

// SelfProvisionOrg is the authenticated fallback used by the frontend
// Next.js proxy when the Clerk webhook didn't fire (or arrived after the
// dashboard first loaded). Gated by a shared secret (MG_INTERNAL_PROVISION_TOKEN)
// known only to the API and the frontend's server-side proxy route —
// the secret never reaches the browser.
//
// POST /api/v1/orgs/self-provision
// Header: X-Internal-Provision-Token: <secret>
// Body  : {"org_id": "...", "org_name": "..."}
func (h *OnboardingHandler) SelfProvisionOrg(w http.ResponseWriter, r *http.Request) {
	body, ok := readProvisionBody(w, r)
	if !ok {
		return
	}

	// G3-04: constant-time compare on the shared-secret header. Refuse
	// with 401 if the token doesn't match or is unconfigured.
	if h.internalToken == "" {
		h.log.Error("self-provision called but MG_INTERNAL_PROVISION_TOKEN is unconfigured")
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "self-provision disabled"})
		return
	}
	provided := r.Header.Get("X-Internal-Provision-Token")
	if provided == "" || !hmac.Equal([]byte(provided), []byte(h.internalToken)) {
		h.log.Error("self-provision: token mismatch", "remote_addr", r.RemoteAddr)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "self-provision unauthorized"})
		return
	}

	var direct struct {
		OrgID   string `json:"org_id"`
		OrgName string `json:"org_name"`
	}
	if err := json.Unmarshal(body, &direct); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}

	h.provision(w, r, direct.OrgID, direct.OrgName, "self_provision")
}

// readProvisionBody enforces MaxBytesReader and returns the raw bytes
// (also needed verbatim for the HMAC check). Returns ok=false after
// writing an error response on read failure.
func readProvisionBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxProvisionBody))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read body"})
		return nil, false
	}
	return body, true
}

// provision is the shared, post-authentication body of both
// ProvisionOrg and SelfProvisionOrg. By the time it runs, the caller has
// proved authorisation either via Svix HMAC or via the internal-shared-
// secret header.
func (h *OnboardingHandler) provision(
	w http.ResponseWriter, r *http.Request,
	orgID, orgName, source string,
) {
	// G3-11 / G3-13: validate org_id shape before it can reach the DB
	// or the founder Slack channel. The pattern excludes Clerk user IDs
	// (user_…), event IDs (evt_…), and attacker-supplied Markdown.
	if !orgIDPattern.MatchString(orgID) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id must match ^org_[A-Za-z0-9]{1,32}$"})
		return
	}

	// G3-12: in production we refuse Clerk test-mode org IDs. Operators
	// can opt back in via CLERK_TEST_MODE_ALLOW=1 for staging.
	if !h.allowTestMode && strings.HasPrefix(orgID, "org_test_") {
		h.log.Error("rejected test-mode org_id in production", "org_id", orgID)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "test-mode org_id rejected in production"})
		return
	}

	// G3-14: bound org_name length and strip control characters before
	// it reaches the admin dashboard / log indexers.
	orgName = sanitizeOrgName(orgName)
	if len(orgName) > 200 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_name too long (max 200 chars)"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	// G3-02 + G3-03: collapse the prior SELECT EXISTS … INSERT race
	// into a single atomic INSERT … ON CONFLICT (org_id) DO NOTHING
	// RETURNING. If the row already exists, RETURNING is empty and we
	// fall through to the "already_provisioned" path WITHOUT a Clerk
	// PATCH — that backfill is now opt-in via a guard so an attacker
	// cannot pump unauthenticated Clerk-write traffic. Migration
	// 011_unique_org_id.sql adds the UNIQUE constraint this depends on.

	licenseKey, err := generateLicenseKey(license.PrefixForTier(license.TierCredits))
	if err != nil {
		h.log.Error("failed to generate license key", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "key generation failed"})
		return
	}

	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, license.TierCredits, 30*24*time.Hour)
	if err != nil {
		h.log.Error("failed to sign credits JWT", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "license signing failed"})
		return
	}

	// G3-17: credits-tier rows do not expire by calendar time. Use the
	// 2099-12-31 sentinel so the CLI's expiry check is a no-op.
	// G4-12: scan_limit column dropped in migration 017 — middleware
	// CheckScanLimit was retired in Sprint 29 (G1-06).
	// B-1: seal the JWT before persisting; only jwt_token_enc is written.
	jwtEnc, encErr := encodeJWT(h.cr, jwt)
	if encErr != nil {
		h.log.Error("failed to encrypt provisioning JWT", "error", encErr, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}

	// rank=73: wrap the orgs+licenses INSERTs in a single tx so a licenses
	// failure (FK miss, pool exhaustion, statement timeout) rolls back the
	// orgs row instead of leaving a half-provisioned backbone with no
	// license. Per the rank=73 approval-matrix decision, the Clerk PATCH
	// below stays OUTSIDE the tx — Clerk is best-effort and the existing
	// pattern keeps DB as the source of truth.
	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("provision: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}
	defer tx.Rollback(ctx)

	// B-2 / G4-5: the orgs backbone row must exist before the licenses FK
	// (020b adds licenses.org_id -> orgs.org_id ON DELETE CASCADE).
	if _, err := tx.Exec(ctx,
		`INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT (org_id) DO NOTHING`, orgID,
	); err != nil {
		h.log.Error("failed to insert orgs row", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}

	// B-1: store ONLY key_hash (the lookup credential) + the encrypted JWT.
	insertSQL := `
		INSERT INTO licenses (key_hash, org_id, org_name, tier, expires_at, active,
		                      scan_count, credits, jwt_token_enc, jwt_expires_at)
		VALUES ($1, $2, $3, 'credits', $4, true, 0, 0, $5, $6)
		ON CONFLICT (org_id) DO NOTHING
		RETURNING org_id
	`
	var insertedOrg string
	err = tx.QueryRow(ctx, insertSQL,
		license.HashKey(licenseKey), orgID, orgName, neverExpiresAt, jwtEnc, jwtExp,
	).Scan(&insertedOrg)

	if errors.Is(err, pgx.ErrNoRows) {
		// Row already existed — concurrent webhook delivery or a
		// post-signup proxy fallback. Roll back the orgs INSERT (it was a
		// no-op via ON CONFLICT but the tx still has to release). If Clerk
		// confirms the raw key is missing, recover by migrating a validated
		// legacy public key into private metadata or, if none exists, rotating
		// the existing DB row to a fresh key. Otherwise leave the row untouched
		// so a transient Clerk read miss cannot invalidate CI.
		_ = tx.Rollback(ctx)
		recovered, tier, credits, recoverErr := h.recoverMissingClerkLicenseKey(ctx, orgID)
		if recoverErr != nil {
			h.log.Error("self-provision recovery skipped", "error", recoverErr, "org_id", orgID)
		}
		if recovered {
			writeJSON(w, http.StatusOK, map[string]any{
				"status":                  "recovered_existing_license",
				"license_key_provisioned": true,
				"tier":                    tier,
				"credits":                 credits,
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{
			"status":  "already_provisioned",
			"message": "organization already has a license",
		})
		return
	}
	if err != nil {
		h.log.Error("failed to provision org", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("provision: commit tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "provisioning failed"})
		return
	}

	// Sync tier + license key to Clerk metadata in a single PATCH. A
	// failure here is non-fatal (DB is source of truth) but is logged
	// at error level so reconciliation alerts can pick it up.
	if err := h.clerk.UpdateOrgOnUpgrade(orgID, "credits", "", licenseKey); err != nil {
		h.log.Error("failed to write tier+license key to Clerk metadata (DB is source of truth)", "error", err, "org_id", orgID)
	}

	h.log.Info("org provisioned on credits tier", "org_id", orgID, "source", source)

	// G3-09: founder Slack alert runs in a goroutine with a recovered
	// panic boundary, a derived context, and a 10-second budget — no
	// process kill on a malformed Slack response, no goroutine leak on
	// a slow webhook.
	notifyCtx, notifyCancel := context.WithTimeout(context.Background(), 10*time.Second)
	go func() {
		defer notifyCancel()
		defer func() {
			if rec := recover(); rec != nil {
				h.log.Error("founder notify panic", "panic", rec, "org_id", orgID)
			}
		}()
		h.founder.NotifyNewOrg(notifyCtx, orgID)
	}()

	writeJSON(w, http.StatusCreated, map[string]any{
		"status":                  "provisioned",
		"license_key_provisioned": true,
		"tier":                    "credits",
		"credits":                 0,
	})
}

// recoverMissingClerkLicenseKey repairs a narrow post-signup dead end:
// licenses.key_hash exists, but Clerk private_metadata no longer contains the
// raw key, so the dashboard cannot ever reveal it. If an old public-metadata
// key is still present and matches the DB hash, migrate it into private
// metadata without invalidating CI. Otherwise, mint a fresh key. To avoid
// rotating keys on a transient dashboard-side metadata miss, this path first
// asks Clerk directly and only repairs when Clerk confirms the private key is
// absent.
func (h *OnboardingHandler) recoverMissingClerkLicenseKey(
	ctx context.Context,
	orgID string,
) (bool, string, int, error) {
	if h.clerk == nil {
		return false, "", 0, nil
	}
	meta, err := h.clerk.GetOrgMetadata(orgID)
	if err != nil {
		return false, "", 0, fmt.Errorf("check Clerk metadata: %w", err)
	}
	if key, _ := meta.PrivateMetadata["metricguard_license_key"].(string); strings.TrimSpace(key) != "" {
		return false, "", 0, nil
	}
	legacyPublicKey, _ := meta.PublicMetadata["metricguard_license_key"].(string)
	legacyPublicKey = strings.TrimSpace(legacyPublicKey)

	tx, err := h.db.Begin(ctx)
	if err != nil {
		return false, "", 0, fmt.Errorf("begin recovery tx: %w", err)
	}
	defer tx.Rollback(ctx)

	var (
		oldJWTEnc        []byte
		keyHash          []byte
		storedTier       string
		stripeCustomerID string
		active           bool
		credits          int
	)
	if err := tx.QueryRow(ctx, `
		SELECT jwt_token_enc, key_hash, tier,
		       COALESCE(stripe_customer_id, ''), active, credits
		FROM licenses
		WHERE org_id = $1
		FOR UPDATE
	`, orgID).Scan(
		&oldJWTEnc, &keyHash, &storedTier, &stripeCustomerID, &active, &credits,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, "", 0, nil
		}
		return false, "", 0, fmt.Errorf("read existing license: %w", err)
	}
	if !active {
		return false, "", 0, nil
	}

	jwtTier := license.AccessTierForActiveLicense(license.Tier(storedTier))
	dbTier := storedTier
	if storedTier == "free" || storedTier == "pro" || storedTier == "basic" || storedTier == "" {
		dbTier = string(jwtTier)
	}

	if legacyPublicKey != "" {
		if bytes.Equal(keyHash, license.HashKey(legacyPublicKey)) {
			clerkTier := dbTier
			if clerkTier == "" {
				clerkTier = string(jwtTier)
			}
			if err := h.clerk.UpdateOrgOnUpgrade(orgID, clerkTier, stripeCustomerID, legacyPublicKey); err != nil {
				return false, "", 0, fmt.Errorf("migrate legacy public key to Clerk private metadata: %w", err)
			}
			h.log.Info("self-provision migrated legacy public Clerk license key", "org_id", orgID, "tier", clerkTier)
			return true, clerkTier, credits, nil
		}
		h.log.Warn("legacy public Clerk license key did not match DB hash; rotating recovery key", "org_id", orgID)
	}

	newKey, err := generateLicenseKey(license.PrefixForTier(jwtTier))
	if err != nil {
		return false, "", 0, fmt.Errorf("generate recovery key: %w", err)
	}
	jwt, jwtExp, err := h.signer.SignLicenseJWT(orgID, jwtTier, 30*24*time.Hour)
	if err != nil {
		return false, "", 0, fmt.Errorf("sign recovery JWT: %w", err)
	}
	jwtEnc, err := encodeJWT(h.cr, jwt)
	if err != nil {
		return false, "", 0, fmt.Errorf("encrypt recovery JWT: %w", err)
	}

	var (
		oldJTI                    string
		predecessorAlreadyRevoked bool
	)
	if len(oldJWTEnc) > 0 {
		oldJWT, err := decodeJWT(h.cr, oldJWTEnc)
		if err != nil {
			return false, "", 0, fmt.Errorf("decrypt old recovery jwt: %w", err)
		}
		claims, err := h.signer.VerifyStoredLicenseJWT(oldJWT, orgID)
		if err != nil {
			return false, "", 0, fmt.Errorf("verify old recovery jwt: %w", err)
		}
		oldJTI = claims.JTI
		if err := tx.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM revoked_jwts WHERE jti = $1)`,
			oldJTI,
		).Scan(&predecessorAlreadyRevoked); err != nil {
			return false, "", 0, fmt.Errorf("read old recovery revocation: %w", err)
		}
	}

	tag, err := tx.Exec(ctx, `
		UPDATE licenses
		SET tier = $1,
		    key_hash = $2,
		    jwt_token_enc = $3,
		    jwt_expires_at = $4,
		    legacy_key = false
		WHERE org_id = $5 AND active = true
	`, dbTier, license.HashKey(newKey), jwtEnc, jwtExp, orgID)
	if err != nil {
		return false, "", 0, fmt.Errorf("update recovered license: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return false, "", 0, errors.New("update recovered license: unexpected row count")
	}

	// Keep the transaction for the existing rollback/key contract, but do the
	// external PATCH before acquiring the global revocation singleton. A slow
	// Clerk call therefore blocks only this org's locked license row. A durable
	// outbox remains the longer-term way to remove the network call entirely.
	clerkPatchAttempted := true
	rollbackBeforeClerk := func() {
		rollbackCtx, rollbackCancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = tx.Rollback(rollbackCtx)
		rollbackCancel()
	}
	clearClerkKey := func() {
		if !clerkPatchAttempted {
			return
		}
		if clearErr := h.clerk.UpdateOrgLicenseKey(orgID, ""); clearErr != nil {
			h.log.Error("self-provision recovery: failed to clear Clerk key after DB failure",
				"error", clearErr, "org_id", orgID)
		}
	}
	if err := h.clerk.UpdateOrgOnUpgrade(orgID, dbTier, stripeCustomerID, newKey); err != nil {
		// A transport failure can be post-apply. Release the license-row lock,
		// then restore the known precondition (no usable Clerk key) before
		// returning the DB error path.
		rollbackBeforeClerk()
		clearClerkKey()
		return false, "", 0, fmt.Errorf("patch recovered key to Clerk: %w", err)
	}
	if oldJTI != "" && !predecessorAlreadyRevoked {
		tag, err = tx.Exec(ctx,
			`INSERT INTO revoked_jwts (jti, org_id, reason)
			 VALUES ($1, $2, 'self_provision_recovery')`,
			oldJTI, orgID,
		)
		if err != nil || tag.RowsAffected() != 1 {
			// A failing trigger can still hold the revocation singleton. Release
			// the transaction before the compensating Clerk request.
			rollbackBeforeClerk()
			clearClerkKey()
			if err != nil {
				return false, "", 0, fmt.Errorf("revoke old recovery jti: %w", err)
			}
			return false, "", 0, errors.New("revoke old recovery jti: unexpected row count")
		}
	}
	if err := tx.Commit(ctx); err != nil {
		// Best-effort cleanup: avoid leaving Clerk with a freshly displayed
		// key that the DB did not commit. Explicitly close any transaction state
		// before the network call so no row or singleton lock can remain held.
		rollbackBeforeClerk()
		clearClerkKey()
		return false, "", 0, fmt.Errorf("commit recovery tx: %w", err)
	}

	h.log.Info("self-provision recovered missing Clerk license key", "org_id", orgID, "tier", dbTier)
	return true, dbTier, credits, nil
}

// sanitizeOrgName strips ASCII control characters (other than tab) from
// an org name so it cannot poison log search indices or terminal-based
// admin dashboards. Length capping happens at the call site.
func sanitizeOrgName(name string) string {
	return strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\t' {
			return -1
		}
		return r
	}, name)
}

func generateLicenseKey(prefix string) (string, error) {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return prefix + hex.EncodeToString(b), nil
}
