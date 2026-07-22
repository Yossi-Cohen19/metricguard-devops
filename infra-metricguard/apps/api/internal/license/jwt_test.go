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

func TestFeaturesForTierPaidEngineAndUploadParity(t *testing.T) {
	for _, tier := range []Tier{TierCredits, TierBasic, TierEnterprise} {
		features := featuresForTier(tier)
		for _, name := range []string{
			"semgrep", "dfa", "python_ssa", "go_ssa", "ts_ssa", "cs_ssa",
			"java_ssa", "signal_quality", "cloud_sdk_scanners", "upload",
		} {
			if got := features[name]; got != true {
				t.Errorf("featuresForTier(%q)[%q]: want true, got %v", tier, name, got)
			}
		}
	}
}

func TestSignCreditsJWTAdvertisesCloudScannersAndUpload(t *testing.T) {
	s := devSigner(t)
	tok, _, err := s.SignLicenseJWT("org_credits", TierCredits, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	parts := strings.Split(tok, ".")
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	var claims Claims
	if err := json.Unmarshal(payload, &claims); err != nil {
		t.Fatalf("unmarshal claims: %v", err)
	}
	if claims.Tier != TierCredits {
		t.Fatalf("tier: want credits, got %q", claims.Tier)
	}
	for _, name := range []string{"cloud_sdk_scanners", "upload"} {
		if got := claims.Features[name]; got != true {
			t.Errorf("signed Credits features[%q]: want true, got %v", name, got)
		}
	}
}

func TestFeaturesForTierDoesNotAdvertiseEnterpriseOnlyControls(t *testing.T) {
	for _, tier := range []Tier{TierCredits, TierBasic, TierEnterprise} {
		features := featuresForTier(tier)
		for _, name := range []string{"lcfl", "offline", "on_prem", "staged_scan", "pr_comment"} {
			if _, exists := features[name]; exists {
				t.Errorf("featuresForTier(%q) unexpectedly advertises %q", tier, name)
			}
		}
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

// G2-Issue-6 + G2-Issue-17: every minted license JWT carries iss, aud,
// nbf, and features_version. The CLI verifier currently treats iss/aud
// as advisory (accepts tokens missing them — 30-day rotation window
// for the install base) but the server MUST stamp them so a future
// CLI release can begin enforcing.
func TestSignLicenseJWT_HasIssAudNbfFeaturesVersion(t *testing.T) {
	s := devSigner(t)
	tok, _, err := s.SignLicenseJWT("org_acme", TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	parts := strings.Split(tok, ".")
	if len(parts) != 3 {
		t.Fatalf("expected 3-part JWT, got %d", len(parts))
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	// Decode as a generic map first so we can assert the JSON tags
	// the CLI verifier (and any future audit) will actually see.
	var raw map[string]any
	if err := json.Unmarshal(payload, &raw); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if got, _ := raw["iss"].(string); got != "metricguard" {
		t.Errorf(`iss: want "metricguard", got %q`, got)
	}
	if got, _ := raw["aud"].(string); got != "metricguard-cli" {
		t.Errorf(`aud: want "metricguard-cli", got %q`, got)
	}
	nbf, ok := raw["nbf"].(float64)
	if !ok {
		t.Fatalf("nbf claim missing or wrong type: %#v", raw["nbf"])
	}
	iat, _ := raw["iat"].(float64)
	if nbf >= iat {
		t.Errorf("nbf should precede iat (clock-skew tolerance), got nbf=%v iat=%v", nbf, iat)
	}
	if got, _ := raw["features_version"].(float64); got != 1 {
		t.Errorf("features_version: want 1, got %v", got)
	}
}

// G2-Issue-6: SignDeepScanToken also stamps iss/aud/nbf so a future
// CLI that pins on aud="metricguard-cli" will accept both license and
// deep-scan tokens.
func TestSignDeepScanToken_HasIssAudNbf(t *testing.T) {
	s := devSigner(t)
	tok, _, err := s.SignDeepScanToken("org_acme", 0)
	if err != nil {
		t.Fatalf("SignDeepScanToken: %v", err)
	}
	parts := strings.Split(tok, ".")
	payload, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var raw map[string]any
	if err := json.Unmarshal(payload, &raw); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if got, _ := raw["iss"].(string); got != "metricguard" {
		t.Errorf(`iss: want "metricguard", got %q`, got)
	}
	if got, _ := raw["aud"].(string); got != "metricguard-cli" {
		t.Errorf(`aud: want "metricguard-cli", got %q`, got)
	}
	if _, ok := raw["nbf"].(float64); !ok {
		t.Errorf("nbf claim missing on deep-scan token")
	}
}

// TestPrefixForTier locks in the per-tier key prefix mapping so a future
// refactor cannot silently collapse Credits onto the legacy Basic prefix
// again. Pre-fix, the function returned "mg_basic_" for both Credits and
// Basic, so a Credits customer's regenerated key showed the legacy
// product's prefix in the dashboard even though the JWT inside said
// tier:credits. Legacy `pro` rows are the inverse: they are
// Enterprise-equivalent and must not regenerate another mg_basic key.
// CLI was unaffected when it already had a valid JWT (it reads the JWT, not
// the prefix), but refresh/regenerate and tier-routing logs were confusing.
func TestPrefixForTier(t *testing.T) {
	cases := []struct {
		tier Tier
		want string
	}{
		{TierEnterprise, "mg_ent_"},
		{TierCredits, "mg_credits_"},
		{TierBasic, "mg_basic_"},
		{Tier("pro"), "mg_ent_"},      // legacy 'pro' is Enterprise-equivalent
		{Tier("free"), "mg_credits_"}, // legacy 'free' → credits default
		{Tier(""), "mg_credits_"},     // empty / unset → credits default
		{Tier("unknown"), "mg_credits_"},
	}
	for _, tc := range cases {
		got := PrefixForTier(tc.tier)
		if got != tc.want {
			t.Errorf("PrefixForTier(%q) = %q; want %q", tc.tier, got, tc.want)
		}
	}
}

func TestCanonicalTier(t *testing.T) {
	cases := []struct {
		tier Tier
		want Tier
	}{
		{TierEnterprise, TierEnterprise},
		{TierCredits, TierCredits},
		{TierBasic, TierBasic},
		{Tier("pro"), TierEnterprise},
		{Tier("free"), Tier("free")},
		{Tier("unknown"), Tier("unknown")},
	}
	for _, tc := range cases {
		if got := CanonicalTier(tc.tier); got != tc.want {
			t.Errorf("CanonicalTier(%q) = %q; want %q", tc.tier, got, tc.want)
		}
	}
}

func TestAccessTierForActiveLicense(t *testing.T) {
	cases := []struct {
		tier Tier
		want Tier
	}{
		{TierEnterprise, TierEnterprise},
		{TierCredits, TierCredits},
		{TierBasic, TierCredits},
		{Tier("pro"), TierEnterprise},
		{Tier("free"), TierCredits},
		{Tier("unknown"), TierCredits},
		{Tier(""), TierCredits},
	}
	for _, tc := range cases {
		if got := AccessTierForActiveLicense(tc.tier); got != tc.want {
			t.Errorf("AccessTierForActiveLicense(%q) = %q; want %q", tc.tier, got, tc.want)
		}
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

func signStoredClaimsForTest(t *testing.T, signer *Signer, claims Claims) string {
	t.Helper()
	token, err := signer.sign(claims)
	if err != nil {
		t.Fatalf("sign stored claims: %v", err)
	}
	return token
}

func signStoredClaimsWithHeaderForTest(
	t *testing.T, signer *Signer, claims Claims, algorithm, tokenType string,
) string {
	t.Helper()
	headerJSON, err := json.Marshal(map[string]string{"alg": algorithm, "typ": tokenType})
	if err != nil {
		t.Fatalf("marshal test header: %v", err)
	}
	payloadJSON, err := json.Marshal(claims)
	if err != nil {
		t.Fatalf("marshal test claims: %v", err)
	}
	signingInput := b64url(headerJSON) + "." + b64url(payloadJSON)
	signature := ed25519.Sign(signer.priv, []byte(signingInput))
	return signingInput + "." + b64url(signature)
}

func validStoredClaimsForTest() Claims {
	now := time.Now().UTC()
	return Claims{
		Subject:   "org_stored",
		Issuer:    jwtIssuer,
		Audience:  jwtAudienceCLI,
		Tier:      TierEnterprise,
		Type:      TypeLicense,
		IssuedAt:  now.Add(-48 * time.Hour).Unix(),
		NotBefore: now.Add(-48*time.Hour - jwtNotBeforeSkew).Unix(),
		ExpiresAt: now.Add(-24 * time.Hour).Unix(),
		JTI:       "123e4567-e89b-12d3-a456-426614174000",
	}
}

func TestVerifyStoredLicenseJWT_AllowsExpiredAndExactLegacyEnvelope(t *testing.T) {
	signer := devSigner(t)
	claims := validStoredClaimsForTest()
	token := signStoredClaimsForTest(t, signer, claims)

	got, err := signer.VerifyStoredLicenseJWT(token, claims.Subject)
	if err != nil {
		t.Fatalf("expired signer-owned token rejected: %v", err)
	}
	if got.JTI != claims.JTI || got.ExpiresAt != claims.ExpiresAt {
		t.Fatalf("verified claims = %+v, want jti=%q exp=%d", got, claims.JTI, claims.ExpiresAt)
	}
	if _, err := signer.VerifyLicenseJWT(token); err == nil {
		t.Fatal("ordinary presented-token verification accepted expired token")
	}

	claims.Issuer = ""
	claims.Audience = ""
	legacy := signStoredClaimsForTest(t, signer, claims)
	if _, err := signer.VerifyStoredLicenseJWT(legacy, claims.Subject); err != nil {
		t.Fatalf("paired pre-issuer legacy envelope rejected: %v", err)
	}
}

func TestVerifyStoredLicenseJWT_RejectsUntrustedOrNoncanonicalPredecessors(t *testing.T) {
	signer := devSigner(t)
	base := validStoredClaimsForTest()

	tests := []struct {
		name            string
		mutate          func(*Claims)
		expectedSubject string
	}{
		{name: "wrong subject", expectedSubject: "org_other"},
		{name: "missing subject", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Subject = "" }},
		{name: "deep scan type", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Type = TypeDeepScan }},
		{name: "missing type", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Type = "" }},
		{name: "wrong issuer", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Issuer = "foreign" }},
		{name: "wrong audience", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Audience = "foreign" }},
		{name: "partial legacy issuer", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Audience = "" }},
		{name: "partial legacy audience", expectedSubject: base.Subject, mutate: func(c *Claims) { c.Issuer = "" }},
		{name: "missing jti", expectedSubject: base.Subject, mutate: func(c *Claims) { c.JTI = "" }},
		{name: "uppercase jti", expectedSubject: base.Subject, mutate: func(c *Claims) { c.JTI = strings.ToUpper(c.JTI) }},
		{name: "compact jti", expectedSubject: base.Subject, mutate: func(c *Claims) { c.JTI = strings.ReplaceAll(c.JTI, "-", "") }},
		{name: "missing issued at", expectedSubject: base.Subject, mutate: func(c *Claims) { c.IssuedAt = 0 }},
		{name: "invalid lifetime", expectedSubject: base.Subject, mutate: func(c *Claims) { c.ExpiresAt = c.IssuedAt }},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			claims := base
			if tc.mutate != nil {
				tc.mutate(&claims)
			}
			token := signStoredClaimsForTest(t, signer, claims)
			if _, err := signer.VerifyStoredLicenseJWT(token, tc.expectedSubject); err == nil {
				t.Fatal("invalid stored predecessor was accepted")
			}
		})
	}

	foreign := devSigner(t)
	foreignToken := signStoredClaimsForTest(t, foreign, base)
	if _, err := signer.VerifyStoredLicenseJWT(foreignToken, base.Subject); err == nil {
		t.Fatal("foreign signer token was accepted")
	}

	tamperedParts := strings.Split(signStoredClaimsForTest(t, signer, base), ".")
	tamperedParts[1] = b64url([]byte(`{"sub":"org_stored"}`))
	if _, err := signer.VerifyStoredLicenseJWT(strings.Join(tamperedParts, "."), base.Subject); err == nil {
		t.Fatal("tampered stored token was accepted")
	}
}

func TestVerifyStoredLicenseJWT_RejectsInvalidSignedHeaderAndNilSigner(t *testing.T) {
	signer := devSigner(t)
	claims := validStoredClaimsForTest()
	for _, tc := range []struct {
		name, algorithm, tokenType string
	}{
		{name: "wrong algorithm", algorithm: "HS256", tokenType: "JWT"},
		{name: "wrong type", algorithm: "EdDSA", tokenType: "REVOCATION"},
		{name: "missing header", algorithm: "", tokenType: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := signStoredClaimsWithHeaderForTest(
				t, signer, claims, tc.algorithm, tc.tokenType,
			)
			if _, err := signer.VerifyStoredLicenseJWT(token, claims.Subject); err == nil {
				t.Fatal("invalid signed header was accepted")
			}
		})
	}

	var nilSigner *Signer
	if _, err := nilSigner.VerifyStoredLicenseJWT("x.y.z", claims.Subject); err == nil {
		t.Fatal("nil signer did not fail closed")
	}
}
