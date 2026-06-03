package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/license"
	"github.com/metricguard/api/internal/model"
)

// TestLicenseValidate_ForgedBearer_RespondsTokenInvalid pins the response-shape
// for the wrong-signer branch in Validate (license.go:127-133). A bearer
// signed by a DIFFERENT license.Signer must fail JWT verification and surface
// {Valid:false, Message:"license token invalid"}, NOT 5xx or Valid:true.
//
// Matrix decision (rank=38): pin the response shape rather than the
// underlying jwt.ErrSignatureInvalid value so this test survives a future
// jwt library upgrade that re-keys its sentinel errors. The handler's
// contract with the CLI is the JSON response; tying the assertion to the
// internal error type would be needlessly brittle.
//
// Skipped unless MG_TEST_DB_DSN points at a migrated PostgreSQL. Run:
// `make local-up` then
// `MG_TEST_DB_DSN=postgres://… go test ./internal/handler -run TestLicenseValidate_`.
//
// Audit batch rank=38 (R934-followup infra-metricguard audit, MEDIUM).
func TestLicenseValidate_ForgedBearer_RespondsTokenInvalid(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()

	// The handler's signer (the one the API would mint with).
	signer, err := license.GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("signer: %v", err)
	}
	cr, _ := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x44}, 32)}, "v1")
	h := NewLicenseHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)), signer, nil, cr)

	const org = "org_forgedbearer"
	const key = "mg_ent_forged00000000000000000000000000000"
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	})
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active)
		 VALUES ($1, $2, 'enterprise', now() + interval '30 days', true)`,
		license.HashKey(key), org,
	); err != nil {
		t.Fatalf("insert license: %v", err)
	}

	// Mint a bearer with a DIFFERENT (foreign) signer — same key shape, same
	// claims layout, but signed by a different Ed25519 keypair, so the
	// handler's signer rejects the signature. This is the moral equivalent
	// of a stolen-and-resigned JWT.
	foreign, err := license.GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("foreign signer: %v", err)
	}
	forgedTok, _, err := foreign.SignLicenseJWT(org, license.TierEnterprise, 30*24*60*60*1e9)
	if err != nil {
		t.Fatalf("sign forged: %v", err)
	}

	body, _ := json.Marshal(model.LicenseValidationRequest{LicenseKey: key})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/license/validate", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+forgedTok)
	rec := httptest.NewRecorder()
	h.Validate(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("got %d, want 200 (per Validate's design even bad bearers return 200 with Valid:false): %s", rec.Code, rec.Body.String())
	}
	var resp model.LicenseValidationResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Valid {
		t.Fatalf("expected Valid:false on forged bearer, got Valid:true (%+v)", resp)
	}
	if !strings.Contains(resp.Message, "token invalid") {
		t.Fatalf("expected message to contain 'token invalid', got %q", resp.Message)
	}
}

// TestLicenseValidate_DBError_Responds503 pins the fail-closed 503 path
// (license.go:82-91): when the key-lookup SELECT returns a non-ErrNoRows
// error, the handler must respond with 503 + Valid:false + Message:"service
// temporarily unavailable" so the CLI distinguishes "your key is invalid"
// (don't retry, prompt user) from "infra blip" (back off + retry).
//
// We trigger the DB error by closing the pool BEFORE calling Validate — every
// subsequent query returns "closed pool" which is neither pgx.ErrNoRows nor
// nil. Same fixture-skip pattern as the rest of the *_db_test.go suite.
func TestLicenseValidate_DBError_Responds503(t *testing.T) {
	pool := b1TestPool(t)
	signer, err := license.GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		pool.Close()
		t.Fatalf("signer: %v", err)
	}
	cr, _ := crypto.New(map[string][]byte{"v1": bytes.Repeat([]byte{0x44}, 32)}, "v1")
	h := NewLicenseHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)), signer, nil, cr)

	// Close the pool BEFORE invoking the handler. Every subsequent query
	// returns a "pool closed" error → the SELECT's err is non-nil and NOT
	// pgx.ErrNoRows, so the handler must take the 503 fail-closed branch.
	pool.Close()

	body, _ := json.Marshal(model.LicenseValidationRequest{LicenseKey: "mg_ent_dberr0000000000000000000000000000000"})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/license/validate", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	h.Validate(rec, req)

	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("got %d, want 503 (fail-closed on DB error): %s", rec.Code, rec.Body.String())
	}
	var resp model.LicenseValidationResponse
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Valid {
		t.Fatalf("expected Valid:false on DB error, got Valid:true (%+v)", resp)
	}
	if !strings.Contains(resp.Message, "service temporarily unavailable") {
		t.Fatalf("expected message to contain 'service temporarily unavailable', got %q", resp.Message)
	}
}
