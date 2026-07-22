package main

import (
	"crypto/rand"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/license"
)

const testOrg = "org_preflight_fixture"

func newKey(t *testing.T) []byte {
	t.Helper()
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		t.Fatalf("rand: %v", err)
	}
	return k
}

func newCrypto(t *testing.T, key []byte, dekID string) *crypto.Crypto {
	t.Helper()
	c, err := crypto.New(map[string][]byte{dekID: key}, dekID)
	if err != nil {
		t.Fatalf("crypto.New: %v", err)
	}
	return c
}

func newSigner(t *testing.T) *license.Signer {
	t.Helper()
	s, err := license.GenerateDevSigner(slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatalf("GenerateDevSigner: %v", err)
	}
	return s
}

// storedToken returns a signed connected-license JWT plus its JTI, matching
// what a real licenses.jwt_token_enc row holds.
func storedToken(t *testing.T, s *license.Signer) (string, string) {
	t.Helper()
	tok, _, err := s.SignLicenseJWT(testOrg, license.TierEnterprise, 30*24*time.Hour)
	if err != nil {
		t.Fatalf("SignLicenseJWT: %v", err)
	}
	claims, err := s.VerifyStoredLicenseJWT(tok, testOrg)
	if err != nil {
		t.Fatalf("VerifyStoredLicenseJWT: %v", err)
	}
	return tok, claims.JTI
}

func seal(t *testing.T, c *crypto.Crypto, token, label string) []byte {
	t.Helper()
	enc, err := c.Encrypt([]byte(token), label)
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	return enc
}

func TestClassifyRow_HealthyRowPasses(t *testing.T) {
	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")
	tok, jti := storedToken(t, signer)

	got := classifyRow(cr, signer, testOrg, seal(t, cr, tok, handler.LabelJWT), jti)

	if got.Status != "pass" || got.Class != classOK {
		t.Fatalf("want pass/%s, got %s/%s (%s)", classOK, got.Status, got.Class, got.Detail)
	}
	if got.DEKID != "v1" || got.EnvelopeVer != 1 {
		t.Errorf("envelope metadata not surfaced: dek_id=%q v=%d", got.DEKID, got.EnvelopeVer)
	}
}

func TestClassifyRow_MissingJTIReportsRebindNotFailure(t *testing.T) {
	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")
	tok, _ := storedToken(t, signer)

	// Pre-044 state: ciphertext present, no persisted identity yet. The gate
	// repairs this rather than refusing to boot, so it must not read as a fail.
	got := classifyRow(cr, signer, testOrg, seal(t, cr, tok, handler.LabelJWT), "")

	if got.Status != "pass" || got.Class != classJTIWouldRebind {
		t.Fatalf("want pass/%s, got %s/%s", classJTIWouldRebind, got.Status, got.Class)
	}
}

// The exact staging defect: key material replaced while dek_id stayed "v1", so
// the envelope names a key that IS loaded but is not the one that sealed it.
func TestClassifyRow_ReplacedKeyMaterialSameDEKID(t *testing.T) {
	signer := newSigner(t)
	oldCrypto := newCrypto(t, newKey(t), "v1")
	newCryptoEngine := newCrypto(t, newKey(t), "v1")
	tok, jti := storedToken(t, signer)

	orphaned := seal(t, oldCrypto, tok, handler.LabelJWT)
	got := classifyRow(newCryptoEngine, signer, testOrg, orphaned, jti)

	if got.Status != "fail" || got.Class != classKeyMismatch {
		t.Fatalf("want fail/%s, got %s/%s", classKeyMismatch, got.Status, got.Class)
	}
}

func TestClassifyRow_MislabeledAADIsDistinguishedFromKeyMismatch(t *testing.T) {
	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")
	tok, jti := storedToken(t, signer)

	// Same key, wrong additional-authenticated-data label. GCM rejects this
	// identically to a wrong key, so the classifier must separate the two —
	// they have completely different remediations.
	got := classifyRow(cr, signer, testOrg, seal(t, cr, tok, handler.LabelConfig), jti)

	if got.Status != "fail" || got.Class != classAADMislabeled {
		t.Fatalf("want fail/%s, got %s/%s", classAADMislabeled, got.Status, got.Class)
	}
}

func TestClassifyRow_UnknownDEKID(t *testing.T) {
	signer := newSigner(t)
	sealer := newCrypto(t, newKey(t), "v0")
	reader := newCrypto(t, newKey(t), "v1")
	tok, jti := storedToken(t, signer)

	got := classifyRow(reader, signer, testOrg, seal(t, sealer, tok, handler.LabelJWT), jti)

	if got.Status != "fail" || got.Class != classUnknownDEKID {
		t.Fatalf("want fail/%s, got %s/%s", classUnknownDEKID, got.Status, got.Class)
	}
}

func TestClassifyRow_NotAnEnvelope(t *testing.T) {
	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")

	got := classifyRow(cr, signer, testOrg, []byte("eyJhbGciOiJFZERTQSJ9.legacy-plaintext"), "")

	if got.Status != "fail" || got.Class != classNotEnvelope {
		t.Fatalf("want fail/%s, got %s/%s", classNotEnvelope, got.Status, got.Class)
	}
}

// A decryptable row signed by a DIFFERENT signer must fail: the startup gate
// fails closed on verify errors too, not only decrypt errors.
func TestClassifyRow_DecryptsButWrongSignerFails(t *testing.T) {
	cr := newCrypto(t, newKey(t), "v1")
	tok, jti := storedToken(t, newSigner(t))

	got := classifyRow(cr, newSigner(t), testOrg, seal(t, cr, tok, handler.LabelJWT), jti)

	if got.Status != "fail" || got.Class != classVerifyFailed {
		t.Fatalf("want fail/%s, got %s/%s", classVerifyFailed, got.Status, got.Class)
	}
}

func TestClassifyRow_WithoutSignerIsMarkedInconclusiveNotPassing(t *testing.T) {
	signer := newSigner(t)
	cr := newCrypto(t, newKey(t), "v1")
	tok, jti := storedToken(t, signer)

	got := classifyRow(cr, nil, testOrg, seal(t, cr, tok, handler.LabelJWT), jti)

	if got.Class != classVerifySkipped {
		t.Fatalf("want class %s, got %s", classVerifySkipped, got.Class)
	}
}

// No row report may ever carry token, ciphertext, or key material. This is the
// property that lets the JSON report be committed as evidence.
func TestClassifyRow_NeverLeaksSecretMaterial(t *testing.T) {
	signer := newSigner(t)
	key := newKey(t)
	cr := newCrypto(t, key, "v1")
	tok, jti := storedToken(t, signer)
	enc := seal(t, cr, tok, handler.LabelJWT)

	wrongKeyReader := newCrypto(t, newKey(t), "v1")
	reports := []rowReport{
		classifyRow(cr, signer, testOrg, enc, jti),
		classifyRow(cr, signer, testOrg, enc, ""),
		classifyRow(wrongKeyReader, signer, testOrg, enc, jti),
		classifyRow(cr, newSigner(t), testOrg, enc, jti),
		classifyRow(cr, nil, testOrg, enc, jti),
	}
	// The JWT's own segments are the highest-value leak; check each separately
	// so a partial echo (e.g. just the payload) still trips the test.
	needles := append(strings.Split(tok, "."), tok, string(enc))
	for i, r := range reports {
		hay := r.OrgID + "|" + r.Status + "|" + r.Class + "|" + r.Detail + "|" + r.DEKID
		for _, n := range needles {
			if n == "" {
				continue
			}
			if strings.Contains(hay, n) {
				t.Fatalf("report[%d] leaked secret material: class=%s", i, r.Class)
			}
		}
		if strings.Contains(hay, jti) {
			t.Fatalf("report[%d] leaked the JTI", i)
		}
	}
}

func TestSanitize_TruncatesAndKeepsVerifierVocabulary(t *testing.T) {
	long := "unexpected wrapper: license/jwt: " + strings.Repeat("x", 500)
	got := sanitize(long)
	if !strings.HasPrefix(got, "license/jwt: ") {
		t.Errorf("want the verifier prefix retained, got %q", got[:min(40, len(got))])
	}
	if len(got) > 120 {
		t.Errorf("want <=120 chars, got %d", len(got))
	}
}
