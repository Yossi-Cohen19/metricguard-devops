package license

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func devSigner(t *testing.T) *Signer {
	t.Helper()
	s, err := GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	return s
}

func TestSignLicenseJWT_RoundTrip(t *testing.T) {
	s := devSigner(t)
	tok, exp, err := s.SignLicenseJWT("org_acme", TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	if exp.Before(time.Now()) {
		t.Fatalf("expected future expiry, got %v", exp)
	}

	parts := strings.Split(tok, ".")
	if len(parts) != 3 {
		t.Fatalf("expected 3-part JWT, got %d", len(parts))
	}

	// Verify signature with the public key half of the same keypair.
	pub := s.priv.Public().(ed25519.PublicKey)
	signingInput := []byte(parts[0] + "." + parts[1])
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		t.Fatalf("decode signature: %v", err)
	}
	if !ed25519.Verify(pub, signingInput, sig) {
		t.Fatal("signature verification failed for own-issued token")
	}

	// Decode payload and assert claims.
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	var c Claims
	if err := json.Unmarshal(payload, &c); err != nil {
		t.Fatalf("unmarshal claims: %v", err)
	}
	if c.Subject != "org_acme" {
		t.Errorf("sub: want org_acme, got %q", c.Subject)
	}
	if c.Tier != TierEnterprise {
		t.Errorf("tier: want enterprise, got %q", c.Tier)
	}
	if c.Type != TypeLicense {
		t.Errorf("type: want license, got %q", c.Type)
	}
	if c.JTI == "" {
		t.Error("jti: empty")
	}
	if got := c.Features["upload"]; got != true {
		t.Errorf("features.upload: want true for enterprise, got %v", got)
	}
}

func TestSignDeepScanToken_HasShortExpiry(t *testing.T) {
	s := devSigner(t)
	tok, exp, err := s.SignDeepScanToken("org_acme", 0) // default 24h
	if err != nil {
		t.Fatalf("SignDeepScanToken: %v", err)
	}
	if d := time.Until(exp); d > 25*time.Hour || d < 23*time.Hour {
		t.Errorf("expected ~24h expiry, got %v", d)
	}
	parts := strings.Split(tok, ".")
	payload, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var c Claims
	_ = json.Unmarshal(payload, &c)
	if c.Type != TypeDeepScan {
		t.Errorf("type: want deep_scan, got %q", c.Type)
	}
}

func TestLoadSignerFromPEM_RejectsRSAKey(t *testing.T) {
	// Wrong-type PEM should return a clear error rather than panic.
	bogus := []byte("-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAA==\n-----END RSA PRIVATE KEY-----\n")
	if _, err := LoadSignerFromPEM(bogus); err == nil {
		t.Fatal("expected error for non-Ed25519 PEM, got nil")
	}
}

func TestSigner_RejectsTamperedToken(t *testing.T) {
	s := devSigner(t)
	tok, _, err := s.SignLicenseJWT("org_acme", TierBasic, time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	parts := strings.Split(tok, ".")

	// Flip a byte in the payload — signature should no longer verify.
	payload, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var c Claims
	_ = json.Unmarshal(payload, &c)
	c.Tier = TierEnterprise
	tampered, _ := json.Marshal(c)
	parts[1] = base64.RawURLEncoding.EncodeToString(tampered)

	pub := s.priv.Public().(ed25519.PublicKey)
	signingInput := []byte(parts[0] + "." + parts[1])
	sig, _ := base64.RawURLEncoding.DecodeString(parts[2])
	if ed25519.Verify(pub, signingInput, sig) {
		t.Fatal("tampered token verified — signature is not actually being checked")
	}
}
