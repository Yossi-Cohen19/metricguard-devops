// Security regression tests for the onboarding handler. The audit
// (G3-01, G3-04, G3-11, G3-13, G3-14, G3-15) calls these out as the
// fail-modes a future PR is most likely to silently regress. None of
// these tests touches the DB — they only exercise the *gate* logic
// that fires before any DB call.
package handler

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// newTestHandler returns an OnboardingHandler that has nil DB, Clerk
// and signer — sufficient for the pre-DB gate tests below. A test that
// triggers any DB / signer / Clerk path will panic, which is the
// desired behaviour: those should be in a separate integration test
// against a live PostgreSQL.
func newTestHandler(webhookSecret, internalToken string, allowTestMode bool) *OnboardingHandler {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	return &OnboardingHandler{
		log:           log,
		webhookSecret: webhookSecret,
		internalToken: internalToken,
		allowTestMode: allowTestMode,
	}
}

// TestProvisionOrg_RefusesUnsignedRequest enforces G3-01 — the public
// webhook endpoint MUST refuse a request lacking Svix headers, even
// when the body is shaped like a Clerk webhook envelope.
func TestProvisionOrg_RefusesUnsignedRequest(t *testing.T) {
	h := newTestHandler("whsec_dGVzdA==", "internal-token-xyz", false)

	body := strings.NewReader(`{"type":"organization.created","data":{"id":"org_abc","name":"Acme"}}`)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/orgs/provision", body)
	w := httptest.NewRecorder()

	h.ProvisionOrg(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 Unauthorized, got %d (body=%s)", w.Code, w.Body.String())
	}
}

// TestProvisionOrg_RefusesDirectBodyShape enforces G3-04 — the legacy
// `{"org_id":"..."}` shape MUST NOT bypass signature verification on
// /orgs/provision. Without a signed envelope, the request is refused.
func TestProvisionOrg_RefusesDirectBodyShape(t *testing.T) {
	h := newTestHandler("whsec_dGVzdA==", "internal-token-xyz", false)

	body := strings.NewReader(`{"org_id":"org_attacker","org_name":"x"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/orgs/provision", body)
	w := httptest.NewRecorder()

	h.ProvisionOrg(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unsigned direct body, got %d", w.Code)
	}
}

// TestProvisionOrg_RefusesIgnoredEventTypes enforces G3-11 — a signed
// webhook for any event type other than organization.created is
// acknowledged (so Svix does not retry) without writing a row.
func TestProvisionOrg_RefusesIgnoredEventTypes(t *testing.T) {
	secret := "whsec_dGVzdA=="
	h := newTestHandler(secret, "internal-token-xyz", false)

	body := []byte(`{"type":"user.created","data":{"id":"user_xyz","name":"x"}}`)
	msgID := "msg_ignored_001"
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	sigVal := signTest(t, secret, msgID, ts, string(body))

	req := httptest.NewRequest(http.MethodPost, "/api/v1/orgs/provision", strings.NewReader(string(body)))
	req.Header.Set("svix-id", msgID)
	req.Header.Set("svix-timestamp", ts)
	req.Header.Set("svix-signature", sigVal)
	w := httptest.NewRecorder()

	h.ProvisionOrg(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 OK ignored, got %d", w.Code)
	}
	var resp map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &resp)
	if resp["status"] != "ignored" {
		t.Fatalf("expected status=ignored, got %q", resp["status"])
	}
}

// TestSelfProvisionOrg_RefusesMissingToken enforces G3-04 — the
// frontend-fallback path MUST refuse a request without the shared
// secret.
func TestSelfProvisionOrg_RefusesMissingToken(t *testing.T) {
	h := newTestHandler("whsec_xx", "internal-token-xyz", false)

	body := strings.NewReader(`{"org_id":"org_abc"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/orgs/self-provision", body)
	w := httptest.NewRecorder()

	h.SelfProvisionOrg(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without internal token, got %d", w.Code)
	}
}

// TestSelfProvisionOrg_RefusesWrongToken enforces G3-04.
func TestSelfProvisionOrg_RefusesWrongToken(t *testing.T) {
	h := newTestHandler("whsec_xx", "real-token", false)

	body := strings.NewReader(`{"org_id":"org_abc"}`)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/orgs/self-provision", body)
	req.Header.Set("X-Internal-Provision-Token", "guessed-wrong")
	w := httptest.NewRecorder()

	h.SelfProvisionOrg(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong token, got %d", w.Code)
	}
}

// TestProvisionOrg_RefusesBodyOversize enforces G3-15 — bodies larger
// than the 4 KiB cap are refused at the read step.
func TestProvisionOrg_RefusesBodyOversize(t *testing.T) {
	h := newTestHandler("whsec_dGVzdA==", "internal-token-xyz", false)

	// 5 KiB > 4 KiB cap
	body := strings.Repeat("A", 5*1024)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/orgs/provision", strings.NewReader(body))
	w := httptest.NewRecorder()

	h.ProvisionOrg(w, req)

	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for oversized body, got %d", w.Code)
	}
}

// signTest mirrors VerifyClerkWebhook's HMAC derivation so the tests
// exercise the production gate end-to-end. Any change to the production
// signing scheme breaks these regression tests loudly.
func signTest(t *testing.T, secret, msgID, ts, body string) string {
	t.Helper()
	const prefix = "whsec_"
	var key []byte
	if strings.HasPrefix(secret, prefix) {
		k, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, prefix))
		if err != nil {
			t.Fatalf("decode secret: %v", err)
		}
		key = k
	} else {
		key = []byte(secret)
	}
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(msgID + "." + ts + "." + body))
	return "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}
