package crypto

import (
	"bytes"
	"testing"
)

func testDEKs(t *testing.T) *Crypto {
	t.Helper()
	k1 := bytes.Repeat([]byte{0x11}, 32)
	c, err := New(map[string][]byte{"v1": k1}, "v1")
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return c
}

func TestEncryptDecryptRoundTrip(t *testing.T) {
	c := testDEKs(t)
	for _, pt := range [][]byte{
		[]byte("eyJ0eXAiOiJKV1QifQ.payload.sig"),
		[]byte(`{"webhook_url":"https://hooks.slack.com/services/AAA/BBB/CCC","api_token":"xyz"}`),
		{},
		bytes.Repeat([]byte("a"), 4096),
	} {
		blob, err := c.Encrypt(pt, "jwt_token")
		if err != nil {
			t.Fatalf("Encrypt: %v", err)
		}
		if !IsEnvelope(blob) {
			t.Fatalf("IsEnvelope=false for an encrypted blob")
		}
		got, err := c.Decrypt(blob, "jwt_token")
		if err != nil {
			t.Fatalf("Decrypt: %v", err)
		}
		if !bytes.Equal(got, pt) {
			t.Fatalf("round-trip mismatch: got %q want %q", got, pt)
		}
	}
}

func TestDecryptWrongLabelFails(t *testing.T) {
	c := testDEKs(t)
	blob, err := c.Encrypt([]byte("secret"), "jwt_token")
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	if _, err := c.Decrypt(blob, "config"); err == nil {
		t.Fatalf("expected GCM auth failure when AAD label differs")
	}
}

func TestDecryptWrongKeyFails(t *testing.T) {
	c := testDEKs(t)
	blob, err := c.Encrypt([]byte("secret"), "jwt_token")
	if err != nil {
		t.Fatalf("Encrypt: %v", err)
	}
	other, err := New(map[string][]byte{"v1": bytes.Repeat([]byte{0x22}, 32)}, "v1")
	if err != nil {
		t.Fatalf("New(other): %v", err)
	}
	if _, err := other.Decrypt(blob, "jwt_token"); err == nil {
		t.Fatalf("expected decrypt failure with a different DEK")
	}
}

func TestNonceIsRandomPerEncrypt(t *testing.T) {
	c := testDEKs(t)
	a, _ := c.Encrypt([]byte("same"), "jwt_token")
	b, _ := c.Encrypt([]byte("same"), "jwt_token")
	if bytes.Equal(a, b) {
		t.Fatalf("two encryptions of identical plaintext must differ (random nonce)")
	}
}

func TestIsEnvelopeRejectsLegacy(t *testing.T) {
	cases := map[string]bool{
		`header.payload.signature`:                  false, // raw JWT
		`{"webhook_url":"x","min_severity":"high"}`: false, // legacy config JSON
		`{}`: false, // empty config
		``:   false,
		`{"v":1,"dek_id":"v1","nonce":"AAAA","ct":"BBBB"}`: true,
		`{"v":2,"dek_id":"v1","nonce":"AAAA","ct":"BBBB"}`: false, // wrong version
		`{"v":1,"dek_id":"","nonce":"AAAA","ct":"BBBB"}`:   false, // no dek_id
	}
	for in, want := range cases {
		if got := IsEnvelope([]byte(in)); got != want {
			t.Errorf("IsEnvelope(%q)=%v want %v", in, got, want)
		}
	}
}

func TestNewFailsClosed(t *testing.T) {
	if _, err := New(nil, "v1"); err == nil {
		t.Errorf("expected error for empty key set")
	}
	if _, err := New(map[string][]byte{"v1": {0x01}}, "v1"); err == nil {
		t.Errorf("expected error for short key")
	}
	if _, err := New(map[string][]byte{"v1": bytes.Repeat([]byte{1}, 32)}, "v2"); err == nil {
		t.Errorf("expected error when current dek_id missing")
	}
}

func TestRotationDecryptsOldRowsWithNewCurrent(t *testing.T) {
	k1 := bytes.Repeat([]byte{0x11}, 32)
	k2 := bytes.Repeat([]byte{0x22}, 32)
	// Seal with v1 only.
	old, err := New(map[string][]byte{"v1": k1}, "v1")
	if err != nil {
		t.Fatalf("New old: %v", err)
	}
	blob, _ := old.Encrypt([]byte("legacy-row"), "jwt_token")

	// After rotation: v2 is current, v1 still loaded for historical rows.
	rotated, err := New(map[string][]byte{"v1": k1, "v2": k2}, "v2")
	if err != nil {
		t.Fatalf("New rotated: %v", err)
	}
	got, err := rotated.Decrypt(blob, "jwt_token")
	if err != nil {
		t.Fatalf("Decrypt v1 row after rotation: %v", err)
	}
	if string(got) != "legacy-row" {
		t.Fatalf("got %q", got)
	}
	// New writes use v2.
	nb, _ := rotated.Encrypt([]byte("new-row"), "jwt_token")
	if !IsEnvelope(nb) {
		t.Fatalf("new envelope invalid")
	}
}
