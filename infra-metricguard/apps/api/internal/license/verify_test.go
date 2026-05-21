package license

import (
	"io"
	"log/slog"
	"testing"
	"time"
)

func testSigner(t *testing.T) *Signer {
	t.Helper()
	s, err := GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	return s
}

func TestVerifyLicenseJWT_RoundTrip(t *testing.T) {
	s := testSigner(t)
	tok, _, err := s.SignLicenseJWT("org_abc", TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	claims, err := s.VerifyLicenseJWT(tok)
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if claims.Subject != "org_abc" || claims.Tier != TierEnterprise {
		t.Fatalf("unexpected claims: %+v", claims)
	}
	if claims.JTI == "" {
		t.Fatalf("expected a jti")
	}
}

func TestVerifyLicenseJWT_RejectsTamperedSignature(t *testing.T) {
	s := testSigner(t)
	tok, _, _ := s.SignLicenseJWT("org_abc", TierCredits, time.Hour)
	// Flip the last character of the signature segment.
	b := []byte(tok)
	b[len(b)-1] ^= 0x01
	if _, err := s.VerifyLicenseJWT(string(b)); err == nil {
		t.Fatalf("expected verification failure on a tampered signature")
	}
}

func TestVerifyLicenseJWT_RejectsForeignSigner(t *testing.T) {
	a := testSigner(t)
	b := testSigner(t)
	tok, _, _ := a.SignLicenseJWT("org_abc", TierCredits, time.Hour)
	if _, err := b.VerifyLicenseJWT(tok); err == nil {
		t.Fatalf("a token signed by A must not verify under B's key")
	}
}

func TestVerifyLicenseJWT_RejectsExpired(t *testing.T) {
	s := testSigner(t)
	// Negative validity -> already expired.
	tok, _, err := s.SignLicenseJWT("org_abc", TierCredits, -time.Hour)
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	if _, err := s.VerifyLicenseJWT(tok); err == nil {
		t.Fatalf("expected an expired-token error")
	}
}

func TestVerifyLicenseJWT_RejectsMalformed(t *testing.T) {
	s := testSigner(t)
	for _, bad := range []string{"", "a.b", "not.a.jwt", "x.y.z"} {
		if _, err := s.VerifyLicenseJWT(bad); err == nil {
			t.Errorf("expected error for malformed token %q", bad)
		}
	}
}
