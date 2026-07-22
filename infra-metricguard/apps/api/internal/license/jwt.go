// Package license signs license JWTs with Ed25519. The CLI binary embeds the
// matching public key and verifies tokens offline.
//
// Token shape (JSON Web Token, EdDSA):
//
//	header  : {"alg":"EdDSA","typ":"JWT"}
//	payload : {sub, tier, iat, exp, max_files_per_scan, features, jti}
//	sig     : base64url(ed25519.Sign(privkey, header + "." + payload))
//
// `tier` is one of: "credits", "basic", "enterprise".
// `features` is a flat map of engine flags consumed by metricguard/core/license.py.
package license

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"
)

// TokenType distinguishes a long-lived license token from a short-lived
// "deep scan" golden token (24h, used to override engine gating from the
// dashboard for ad-hoc evaluations).
type TokenType string

const (
	TypeLicense  TokenType = "license"
	TypeDeepScan TokenType = "deep_scan"
)

// Tier is the billing tier embedded in license JWTs.
type Tier string

const (
	TierCredits    Tier = "credits"
	TierBasic      Tier = "basic"
	TierEnterprise Tier = "enterprise"
)

// Default file caps.
const (
	defaultBasicMaxFiles      = 1<<31 - 1 // unlimited under v1.1+ product policy
	defaultEnterpriseMaxFiles = 1<<31 - 1
)

// JWT envelope identifiers. G2-Issue-6: pre-S30 the Claims struct had
// no iss/aud/nbf, so a staging-signed token could not be distinguished
// from a prod-signed token at the verify layer if the same keypair was
// ever installed in both. The signer now stamps both claims on every
// token; the CLI verifier (metricguard/core/license.py) currently
// ignores them (back-compat with the 30-day rotation window) and will
// start enforcing them once the install base has refreshed.
const (
	jwtIssuer        = "metricguard"
	jwtAudienceCLI   = "metricguard-cli"
	jwtFeaturesV     = 1 // G2-Issue-17: schema version on features.
	jwtNotBeforeSkew = 30 * time.Second
)

// PrefixForTier returns the canonical license-key prefix for a given
// tier. Used by both ProvisionOrg and Regenerate so the two cannot
// drift if a new tier is added later.
//
// Per CLAUDE.md and metricguard/core/license.py: the CLI accepts
// mg_credits_*, mg_ent_*, and legacy mg_pro_* / mg_basic_*. Pre-fix this
// function collapsed both TierBasic AND TierCredits onto the legacy
// mg_basic_ prefix, so a Credits-tier customer's regenerated key carried
// the legacy prefix even though the JWT inside said tier:credits. That
// was harmless functionally (the CLI reads the JWT, not the prefix) but
// it (1) lied to customers about their product tier in the dashboard
// key display and (2) made the CLI's tier-routing logs harder to read.
// TierCredits → mg_credits_; TierBasic stays on mg_basic_ for back-compat
// with the retired Basic product (legacy rows pre-credits migration). Unknown
// or unset values default to Credits because there is no customer-facing Free
// tier.
func PrefixForTier(tier Tier) string {
	switch tier {
	case TierEnterprise, Tier("pro"):
		return "mg_ent_"
	case TierCredits:
		return "mg_credits_"
	case TierBasic:
		return "mg_basic_"
	default:
		return "mg_credits_"
	}
}

// CanonicalTier maps legacy DB tier spellings onto the product tiers carried
// inside new JWTs. `pro` was the pre-Enterprise paid tier name and is still
// accepted by API gates, so token minting must treat it as Enterprise. Other
// unknown values are handled by callers so no-row/free states do not
// accidentally gain paid access.
func CanonicalTier(tier Tier) Tier {
	if tier == Tier("pro") {
		return TierEnterprise
	}
	return tier
}

// AccessTierForActiveLicense maps a tier read from an ACTIVE licenses row onto
// the product tier the API should honor. This must not be used for "no row"
// sentinels: only a real active license row graduates legacy free/basic/unknown
// spellings to Credits. There is no customer-facing free tier.
func AccessTierForActiveLicense(tier Tier) Tier {
	tier = CanonicalTier(tier)
	switch tier {
	case TierEnterprise:
		return TierEnterprise
	case TierCredits, TierBasic:
		return TierCredits
	default:
		return TierCredits
	}
}

// Signer signs JWTs with an Ed25519 private key.
type Signer struct {
	priv             ed25519.PrivateKey
	publicB64        string // base64-encoded public key for inclusion in JWT header (kid-equivalent)
	keyID            string // first 16 lowercase hex chars of SHA-256(raw public key)
	revocationIssuer string // allowlisted by deployment environment before serving
}

// LoadSignerFromPEM constructs a Signer from a PEM-encoded PKCS#8 Ed25519
// private key. The PEM is expected to contain a single block of type
// "PRIVATE KEY".
func LoadSignerFromPEM(pemBytes []byte) (*Signer, error) {
	block, _ := pem.Decode(pemBytes)
	if block == nil {
		return nil, errors.New("license/jwt: failed to PEM-decode private key (no PEM block found)")
	}
	if block.Type != "PRIVATE KEY" {
		return nil, fmt.Errorf("license/jwt: expected PEM type 'PRIVATE KEY', got %q", block.Type)
	}

	keyAny, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("license/jwt: parsing PKCS#8 private key: %w", err)
	}
	priv, ok := keyAny.(ed25519.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("license/jwt: expected Ed25519 private key, got %T", keyAny)
	}
	pub := priv.Public().(ed25519.PublicKey)
	return &Signer{
		priv:             priv,
		publicB64:        base64.StdEncoding.EncodeToString(pub),
		keyID:            keyIDForPublicKey(pub),
		revocationIssuer: revocationSnapshotProductionIssuer,
	}, nil
}

// GenerateDevSigner produces an ephemeral Ed25519 signer for local development.
// The resulting public key is logged so a developer can paste it into the
// CLI's MG_JWT_PUBLIC_KEY_PEM env var to verify tokens.
func GenerateDevSigner(log *slog.Logger) (*Signer, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("license/jwt: generate dev keypair: %w", err)
	}
	pubPEM := pem.EncodeToMemory(&pem.Block{
		Type:  "PUBLIC KEY",
		Bytes: mustMarshalPKIX(pub),
	})
	log.Warn("license/jwt: NO MG_JWT_PRIVATE_KEY_PEM configured — generated ephemeral dev keypair (tokens will not survive restart)",
		"public_key_pem", string(pubPEM))
	return &Signer{
		priv:             priv,
		publicB64:        base64.StdEncoding.EncodeToString(pub),
		keyID:            keyIDForPublicKey(pub),
		revocationIssuer: revocationSnapshotProductionIssuer,
	}, nil
}

// PublicKeyBase64 returns the standard-base64 encoded raw 32-byte Ed25519
// public key. Useful for surfacing in /api/v1/license/pubkey endpoints.
func (s *Signer) PublicKeyBase64() string { return s.publicB64 }

// PublicKeyID returns the deterministic identifier used in signed artifact
// headers. It is deliberately derived from the raw Ed25519 public key rather
// than configured independently, so the advertised kid cannot drift from the
// key that actually produced a signature.
func (s *Signer) PublicKeyID() string { return s.keyID }

// PublicKeyPEM returns the PEM-encoded public key (PKIX SubjectPublicKeyInfo).
func (s *Signer) PublicKeyPEM() string {
	pub := s.priv.Public().(ed25519.PublicKey)
	return string(pem.EncodeToMemory(&pem.Block{
		Type:  "PUBLIC KEY",
		Bytes: mustMarshalPKIX(pub),
	}))
}

// Claims is the JWT payload shape. Field names match the keys consumed by
// metricguard/core/license.py — do not rename without updating the CLI.
//
// G2-Issue-6: iss / aud / nbf added in Sprint 30. The CLI verifier
// currently treats missing iss/aud as "accept" so existing cached
// tokens (signed pre-S30) still round-trip; future hardening will
// require them.
// G2-Issue-17: features_version stamps every JWT so an additive or
// renaming change to featuresForTier can be migrated without breaking
// installed CLIs.
type Claims struct {
	Subject         string         `json:"sub"`
	Issuer          string         `json:"iss,omitempty"`
	Audience        string         `json:"aud,omitempty"`
	Tier            Tier           `json:"tier"`
	Type            TokenType      `json:"type,omitempty"`
	IssuedAt        int64          `json:"iat"`
	NotBefore       int64          `json:"nbf,omitempty"`
	ExpiresAt       int64          `json:"exp"`
	MaxFilesPerScan int            `json:"max_files_per_scan"`
	Features        map[string]any `json:"features"`
	FeaturesVersion int            `json:"features_version,omitempty"`
	JTI             string         `json:"jti"`
}

// SignLicenseJWT signs a long-lived license token for an org. Use a 30-day
// `validFor` for credits/basic and 30-day for enterprise too — the CLI
// refreshes opportunistically and falls back to a 7-day grace.
func (s *Signer) SignLicenseJWT(orgID string, tier Tier, validFor time.Duration) (string, time.Time, error) {
	tok, _, exp, err := s.SignLicenseJWTWithJTI(orgID, tier, validFor)
	return tok, exp, err
}

// SignLicenseJWTWithJTI signs a connected license token and returns the
// canonical JTI that was covered by the signature. Lifecycle writers persist
// this value beside jwt_token_enc in the same database statement. Keeping the
// identity independently queryable means an emergency access reduction never
// has to decrypt an old ciphertext or retain the predecessor signing key just
// to publish its revocation tombstone.
func (s *Signer) SignLicenseJWTWithJTI(
	orgID string,
	tier Tier,
	validFor time.Duration,
) (string, string, time.Time, error) {
	now := time.Now().UTC()
	exp := now.Add(validFor)
	maxFiles := defaultBasicMaxFiles
	if tier == TierEnterprise {
		maxFiles = defaultEnterpriseMaxFiles
	}
	claims := Claims{
		Subject:         orgID,
		Issuer:          jwtIssuer,
		Audience:        jwtAudienceCLI,
		Tier:            tier,
		Type:            TypeLicense,
		IssuedAt:        now.Unix(),
		NotBefore:       now.Add(-jwtNotBeforeSkew).Unix(),
		ExpiresAt:       exp.Unix(),
		MaxFilesPerScan: maxFiles,
		Features:        featuresForTier(tier),
		FeaturesVersion: jwtFeaturesV,
		JTI:             uuid.NewString(),
	}
	tok, err := s.sign(claims)
	if err != nil {
		return "", "", time.Time{}, err
	}
	return tok, claims.JTI, exp, nil
}

// SignDeepScanToken signs a 24h golden token usable by Basic/Credits tiers
// to unlock all engines for a single scan run.
func (s *Signer) SignDeepScanToken(orgID string, validFor time.Duration) (string, time.Time, error) {
	if validFor <= 0 {
		validFor = 24 * time.Hour
	}
	now := time.Now().UTC()
	exp := now.Add(validFor)
	claims := Claims{
		Subject:         orgID,
		Issuer:          jwtIssuer,
		Audience:        jwtAudienceCLI,
		Tier:            TierEnterprise, // deep-scan grants enterprise-equivalent engines
		Type:            TypeDeepScan,
		IssuedAt:        now.Unix(),
		NotBefore:       now.Add(-jwtNotBeforeSkew).Unix(),
		ExpiresAt:       exp.Unix(),
		Features:        featuresForTier(TierEnterprise),
		FeaturesVersion: jwtFeaturesV,
		JTI:             uuid.NewString(),
	}
	tok, err := s.sign(claims)
	if err != nil {
		return "", time.Time{}, err
	}
	return tok, exp, nil
}

func (s *Signer) sign(claims Claims) (string, error) {
	return s.signPayload(claims, false)
}

// signPayload signs an arbitrary JSON payload. Existing connected license
// JWTs intentionally retain their legacy two-field header; strict signed
// artifacts opt into the deterministic kid through includeKeyID.
func (s *Signer) signPayload(payload any, includeKeyID bool) (string, error) {
	header := map[string]string{"alg": "EdDSA", "typ": "JWT"}
	if includeKeyID {
		header["kid"] = s.keyID
	}
	hb, err := json.Marshal(header)
	if err != nil {
		return "", err
	}
	pb, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	signingInput := b64url(hb) + "." + b64url(pb)
	sig := ed25519.Sign(s.priv, []byte(signingInput))
	return signingInput + "." + b64url(sig), nil
}

func featuresForTier(tier Tier) map[string]any {
	// Per v1.1+ product policy, every paying tier gets the full engine set.
	// Tier differences are billing-only (credits/basic pay per scan, enterprise
	// is unlimited and adds CI integrations).
	return map[string]any{
		"semgrep":            true,
		"dfa":                true,
		"python_ssa":         true,
		"go_ssa":             true,
		"ts_ssa":             true,
		"cs_ssa":             true,
		"java_ssa":           true,
		"signal_quality":     true,
		"cloud_sdk_scanners": true,
		"upload":             true,
	}
}

func b64url(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

// ExtractJTI decodes the JWT payload (header.payload.signature) without
// verifying the Ed25519 signature and returns the `jti` claim. Production
// revocation writers must use VerifyStoredLicenseJWT instead; this parser is
// retained for diagnostics and tests that already hold a freshly signed token.
func ExtractJTI(token string) (string, error) {
	if token == "" {
		return "", nil
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", nil
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", nil
	}
	var c Claims
	if err := json.Unmarshal(payload, &c); err != nil {
		return "", nil
	}
	return c.JTI, nil
}

// VerifyStoredLicenseJWT verifies a signer-owned connected license token read
// from jwt_token_enc for safe reuse or legacy identity backfill. Unlike
// VerifyLicenseJWT, this path deliberately permits an expired token: a deploy
// backfill must source-bind old ciphertext even after its access lifetime ends.
//
// Connected license tokens have carried type="license" since the original
// launch signer. Only iss/aud were added later, so missing issuer/audience are
// the source-audited legacy compatibility seam; when either is present it must
// match exactly. There is no legitimate connected-token generation that omits
// type or JTI, and every issued JTI is uuid.NewString() canonical form.
func (s *Signer) VerifyStoredLicenseJWT(token, expectedSubject string) (*Claims, error) {
	if expectedSubject == "" {
		return nil, errors.New("license/jwt: expected stored token subject is missing")
	}
	c, err := s.verifySignedClaims(token)
	if err != nil {
		return nil, err
	}
	if c.Subject == "" || c.Subject != expectedSubject {
		return nil, errors.New("license/jwt: stored token subject mismatch")
	}
	if c.Type != TypeLicense {
		return nil, errors.New("license/jwt: stored token is not a connected license token")
	}
	if c.IssuedAt <= 0 || c.ExpiresAt <= c.IssuedAt {
		return nil, errors.New("license/jwt: stored token has an invalid signed lifetime")
	}
	legacyEnvelope := c.Issuer == "" && c.Audience == ""
	currentEnvelope := c.Issuer == jwtIssuer && c.Audience == jwtAudienceCLI
	if !legacyEnvelope && !currentEnvelope {
		return nil, errors.New("license/jwt: stored token issuer or audience mismatch")
	}
	parsedJTI, err := uuid.Parse(c.JTI)
	if err != nil || parsedJTI.String() != c.JTI {
		return nil, errors.New("license/jwt: stored token jti is missing or noncanonical")
	}
	return c, nil
}

// VerifyLicenseJWT verifies the Ed25519 signature and the time claims of a
// presented license JWT and returns its Claims. B-2: this is the server's
// JWT-verify path so /license/validate can reject a presented token whose jti
// has been revoked (or whose signature/exp is invalid). Distinct from
// VerifyStoredLicenseJWT, whose separate policy intentionally accepts expired
// signer-owned tokens for safe reuse and source-bound migration.
func (s *Signer) VerifyLicenseJWT(token string) (*Claims, error) {
	c, err := s.verifySignedClaims(token)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC().Unix()
	if c.ExpiresAt != 0 && now > c.ExpiresAt {
		return nil, errors.New("license/jwt: token expired")
	}
	if c.NotBefore != 0 && now < c.NotBefore {
		return nil, errors.New("license/jwt: token not yet valid")
	}
	return c, nil
}

func (s *Signer) verifySignedClaims(token string) (*Claims, error) {
	if s == nil || len(s.priv) != ed25519.PrivateKeySize {
		return nil, errors.New("license/jwt: signer is not initialized")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errors.New("license/jwt: malformed token")
	}
	headerJSON, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, fmt.Errorf("license/jwt: bad header encoding: %w", err)
	}
	var header struct {
		Algorithm string `json:"alg"`
		Type      string `json:"typ"`
	}
	if err := json.Unmarshal(headerJSON, &header); err != nil {
		return nil, fmt.Errorf("license/jwt: bad header json: %w", err)
	}
	if header.Algorithm != "EdDSA" || header.Type != "JWT" {
		return nil, errors.New("license/jwt: invalid token header")
	}
	signingInput := parts[0] + "." + parts[1]
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return nil, fmt.Errorf("license/jwt: bad signature encoding: %w", err)
	}
	pub := s.priv.Public().(ed25519.PublicKey)
	if !ed25519.Verify(pub, []byte(signingInput), sig) {
		return nil, errors.New("license/jwt: signature verification failed")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, fmt.Errorf("license/jwt: bad payload encoding: %w", err)
	}
	var c Claims
	if err := json.Unmarshal(payload, &c); err != nil {
		return nil, fmt.Errorf("license/jwt: bad payload json: %w", err)
	}
	return &c, nil
}

func mustMarshalPKIX(pub ed25519.PublicKey) []byte {
	b, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		// Marshal of an Ed25519 public key cannot fail; the only error
		// path inside x509 is for unsupported types.
		panic(fmt.Errorf("license/jwt: marshal public key: %w", err))
	}
	return b
}
