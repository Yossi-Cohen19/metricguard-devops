package license

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"
)

func canonicalTestJTI(value int64) string {
	return fmt.Sprintf("00000000-0000-4000-8000-%012x", value)
}

func decodeRevocationJWT(
	t *testing.T, signer *Signer, token string,
) (map[string]any, RevocationSnapshot) {
	t.Helper()
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("signed snapshot has %d JWT parts, want 3", len(parts))
	}
	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		t.Fatalf("decode header: %v", err)
	}
	var header map[string]any
	if err := json.Unmarshal(headerBytes, &header); err != nil {
		t.Fatalf("unmarshal header: %v", err)
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	var payload RevocationSnapshot
	if err := json.Unmarshal(payloadBytes, &payload); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		t.Fatalf("decode signature: %v", err)
	}
	pub := signer.priv.Public().(ed25519.PublicKey)
	if !ed25519.Verify(pub, []byte(parts[0]+"."+parts[1]), sig) {
		t.Fatal("snapshot signature did not verify with signer public key")
	}
	return header, payload
}

func TestSignRevocationSnapshotStrictSchemaAndKeyID(t *testing.T) {
	signer := devSigner(t)
	token, err := signer.SignRevocationSnapshot(
		0,
		2,
		2,
		true,
		[]RevocationEntry{{JTI: canonicalTestJTI(2), Sequence: 2}, {JTI: canonicalTestJTI(1), Sequence: 1}},
		time.Hour,
	)
	if err != nil {
		t.Fatalf("SignRevocationSnapshot: %v", err)
	}
	header, payload := decodeRevocationJWT(t, signer, token)

	if !reflect.DeepEqual(header, map[string]any{
		"alg": "EdDSA",
		"kid": signer.PublicKeyID(),
		"typ": "JWT",
	}) {
		t.Fatalf("header = %#v", header)
	}
	pub := signer.priv.Public().(ed25519.PublicKey)
	digest := sha256.Sum256(pub)
	wantKeyID := hex.EncodeToString(digest[:])[:16]
	if signer.PublicKeyID() != wantKeyID || payload.SignerKeyID != wantKeyID {
		t.Fatalf("kid mismatch: header=%q payload=%q want=%q",
			signer.PublicKeyID(), payload.SignerKeyID, wantKeyID)
	}
	if payload.Type != "revocation_snapshot" || payload.SchemaVersion != 1 {
		t.Fatalf("type/schema = %q/%d", payload.Type, payload.SchemaVersion)
	}
	if payload.Issuer != "https://api.metricguard.io" ||
		payload.Audience != "metricguard-license-revocations" {
		t.Fatalf("iss/aud = %q/%q", payload.Issuer, payload.Audience)
	}
	if payload.ExpiresAt-payload.IssuedAt != int64(time.Hour/time.Second) {
		t.Fatalf("snapshot lifetime = %ds, want %ds",
			payload.ExpiresAt-payload.IssuedAt, int64(time.Hour/time.Second))
	}
	wantEntries := []RevocationEntry{
		{JTI: canonicalTestJTI(1), Sequence: 1},
		{JTI: canonicalTestJTI(2), Sequence: 2},
	}
	if !reflect.DeepEqual(payload.RevokedJTIs, wantEntries) {
		t.Fatalf("ordered entries = %#v, want %#v", payload.RevokedJTIs, wantEntries)
	}
	if payload.EntryCount != len(wantEntries) || !payload.Complete ||
		payload.FromCursor != 0 || payload.Generation != 2 || payload.Cursor != 2 {
		t.Fatalf("snapshot metadata = %+v", payload)
	}
	wantContentSHA, err := canonicalRevocationContentSHA256(0, 2, 2, true, wantEntries)
	if err != nil {
		t.Fatalf("canonicalRevocationContentSHA256: %v", err)
	}
	if payload.ContentSHA256 != wantContentSHA {
		t.Fatalf("content_sha256=%q, want %q", payload.ContentSHA256, wantContentSHA)
	}
	// Golden produced by metricguard.core.license's canonical Python encoder.
	// This pins the producer/consumer byte contract across languages.
	const pythonClientGolden = "b3c1ea6860b901b7f2f8f678a777e4b7222272a10a232c6ec4571f98d031d775"
	if wantContentSHA != pythonClientGolden {
		t.Fatalf("Go/Python canonical digest drift: got %q, want %q",
			wantContentSHA, pythonClientGolden)
	}

	parts := strings.Split(token, ".")
	payloadBytes, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var raw map[string]any
	if err := json.Unmarshal(payloadBytes, &raw); err != nil {
		t.Fatalf("unmarshal raw payload: %v", err)
	}
	gotKeys := make([]string, 0, len(raw))
	for key := range raw {
		gotKeys = append(gotKeys, key)
	}
	sort.Strings(gotKeys)
	wantKeys := []string{
		"aud", "complete", "content_sha256", "cursor", "entry_count", "exp",
		"from_cursor", "generation", "iat", "iss", "revoked_jtis",
		"schema_version", "signer_key_id", "type",
	}
	if !reflect.DeepEqual(gotKeys, wantKeys) {
		t.Fatalf("payload keys = %v, want %v", gotKeys, wantKeys)
	}
}

func TestRevocationSnapshotIssuerIsAllowlistedByDeploymentEnvironment(t *testing.T) {
	cases := []struct {
		environment string
		issuer      string
	}{
		{"production", "https://api.metricguard.io"},
		{"staging", "https://staging-api.metricguard.io"},
		{"dev", "http://localhost"},
	}
	for _, tc := range cases {
		t.Run(tc.environment, func(t *testing.T) {
			signer := devSigner(t)
			if err := signer.ConfigureRevocationEnvironment(tc.environment); err != nil {
				t.Fatal(err)
			}
			token, err := signer.SignRevocationSnapshot(0, 0, 0, true, nil, time.Minute)
			if err != nil {
				t.Fatal(err)
			}
			_, payload := decodeRevocationJWT(t, signer, token)
			if payload.Issuer != tc.issuer {
				t.Fatalf("issuer=%q, want %q", payload.Issuer, tc.issuer)
			}
			if payload.RevokedJTIs == nil || len(payload.RevokedJTIs) != 0 {
				t.Fatalf("empty revoked_jtis must encode as [], got %#v", payload.RevokedJTIs)
			}
		})
	}
	if err := devSigner(t).ConfigureRevocationEnvironment("customer-supplied.example"); err == nil {
		t.Fatal("arbitrary revocation issuer environment was accepted")
	}
}

func TestDefaultRevocationSnapshotTTLMatchesConnectedGraceCeiling(t *testing.T) {
	signer := devSigner(t)
	token, err := signer.SignRevocationSnapshot(0, 0, 0, true, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, payload := decodeRevocationJWT(t, signer, token)
	if got := time.Duration(payload.ExpiresAt-payload.IssuedAt) * time.Second; got != 72*time.Hour {
		t.Fatalf("default signed-evidence TTL=%s, want 72h", got)
	}
}

func TestRevocationCanonicalHashCoversEveryContentField(t *testing.T) {
	entries := []RevocationEntry{{JTI: canonicalTestJTI(1), Sequence: 1}}
	baseline, err := canonicalRevocationContentSHA256(0, 2, 1, false, entries)
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]func() (string, error){
		"complete": func() (string, error) {
			return canonicalRevocationContentSHA256(0, 2, 1, true, entries)
		},
		"cursor": func() (string, error) {
			return canonicalRevocationContentSHA256(0, 2, 2, false, entries)
		},
		"from_cursor": func() (string, error) {
			return canonicalRevocationContentSHA256(1, 2, 1, false, entries)
		},
		"generation": func() (string, error) {
			return canonicalRevocationContentSHA256(0, 3, 1, false, entries)
		},
		"revoked_jtis": func() (string, error) {
			return canonicalRevocationContentSHA256(
				0, 2, 1, false, []RevocationEntry{{JTI: canonicalTestJTI(2), Sequence: 1}},
			)
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			got, err := mutate()
			if err != nil {
				t.Fatal(err)
			}
			if got == baseline {
				t.Fatalf("canonical digest did not change when %s changed", name)
			}
		})
	}
}

func TestSignedRevocationSnapshotTamperIsVisible(t *testing.T) {
	signer := devSigner(t)
	token, err := signer.SignRevocationSnapshot(
		0, 1, 1, true,
		[]RevocationEntry{{JTI: canonicalTestJTI(1), Sequence: 1}}, time.Minute,
	)
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	payloadBytes, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var original map[string]any
	if err := json.Unmarshal(payloadBytes, &original); err != nil {
		t.Fatal(err)
	}
	sig, _ := base64.RawURLEncoding.DecodeString(parts[2])
	pub := signer.priv.Public().(ed25519.PublicKey)

	mutations := map[string]any{
		"type":           "license",
		"schema_version": float64(2),
		"iss":            "https://attacker.example",
		"aud":            "attacker-audience",
		"iat":            float64(0),
		"exp":            float64(1),
		"complete":       false,
		"cursor":         float64(0),
		"from_cursor":    float64(1),
		"generation":     float64(2),
		"entry_count":    float64(0),
		"content_sha256": strings.Repeat("0", 64),
		"signer_key_id":  strings.Repeat("0", 16),
		"revoked_jtis":   []any{},
	}
	for field, value := range mutations {
		t.Run(field, func(t *testing.T) {
			changed := make(map[string]any, len(original))
			for key, originalValue := range original {
				changed[key] = originalValue
			}
			changed[field] = value
			changedBytes, err := json.Marshal(changed)
			if err != nil {
				t.Fatal(err)
			}
			changedPart := base64.RawURLEncoding.EncodeToString(changedBytes)
			if ed25519.Verify(pub, []byte(parts[0]+"."+changedPart), sig) {
				t.Fatalf("signature accepted payload with tampered %s", field)
			}
		})
	}
}

func TestSignRevocationSnapshotRejectsInvalidCompleteness(t *testing.T) {
	signer := devSigner(t)
	cases := []struct {
		name       string
		from       int64
		generation int64
		cursor     int64
		complete   bool
		entries    []RevocationEntry
	}{
		{"complete cursor below generation", 0, 2, 1, true, []RevocationEntry{{canonicalTestJTI(1), 1}}},
		{"incomplete cursor does not advance", 1, 2, 1, false, nil},
		{"incomplete cursor not final entry", 0, 3, 2, false, []RevocationEntry{{canonicalTestJTI(1), 1}}},
		{"duplicate sequence", 0, 2, 2, true, []RevocationEntry{{canonicalTestJTI(1), 1}, {canonicalTestJTI(2), 1}}},
		{"entry beyond generation", 0, 1, 1, true, []RevocationEntry{{canonicalTestJTI(1), 2}}},
		{"non canonical jti bytes", 0, 1, 1, true, []RevocationEntry{{"jti-<html>", 1}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := signer.SignRevocationSnapshot(
				tc.from, tc.generation, tc.cursor, tc.complete, tc.entries, time.Minute,
			); err == nil {
				t.Fatal("expected validation error")
			}
		})
	}
}
