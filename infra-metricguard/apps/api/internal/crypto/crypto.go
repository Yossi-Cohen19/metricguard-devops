// Package crypto provides envelope encryption for recoverable secrets at rest
// (license JWTs and per-tenant integration credentials). High-entropy bearer
// credentials that never need to be re-served (the license key) are hashed, not
// encrypted — see internal/license.HashKey.
//
// Envelope format (stored as JSON in a BYTEA column):
//
//	{"v":1,"dek_id":"v1","nonce":"<base64 12B>","ct":"<base64 AES-256-GCM ct||tag>"}
//
// The data-encryption key (DEK) is delivered out-of-band (ESO-synced from AWS
// Secrets Manager into MG_CRYPTO_DEK; the DEK is itself KMS-encrypted at rest).
// dek_id lets a future key rotation keep older keys loaded to decrypt historical
// rows while sealing new writes with the current key.
package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
)

// envelopeVersion is the on-disk format version. v1 = AES-256-GCM with a
// 12-byte random nonce and the column label as additional authenticated data.
const envelopeVersion = 1

// envelope is the JSON shape persisted in *_enc columns.
type envelope struct {
	V     int    `json:"v"`
	DEKID string `json:"dek_id"`
	Nonce string `json:"nonce"` // base64
	CT    string `json:"ct"`    // base64 (ciphertext||tag)
}

// Crypto performs envelope encryption with one or more named data keys.
type Crypto struct {
	deks    map[string][]byte // dek_id -> 32-byte AES-256 key
	current string            // dek_id used for new Encrypt calls
}

// New builds a Crypto from a map of dek_id -> 32-byte key plus the current id.
// It fails closed: a missing/short key is an error, never a silent plaintext
// fallback.
func New(deks map[string][]byte, current string) (*Crypto, error) {
	if len(deks) == 0 {
		return nil, errors.New("crypto: no data keys provided")
	}
	cur, ok := deks[current]
	if !ok {
		return nil, fmt.Errorf("crypto: current dek_id %q not in key set", current)
	}
	if len(cur) != 32 {
		return nil, fmt.Errorf("crypto: current data key must be 32 bytes (AES-256), got %d", len(cur))
	}
	for id, k := range deks {
		if len(k) != 32 {
			return nil, fmt.Errorf("crypto: data key %q must be 32 bytes, got %d", id, len(k))
		}
	}
	return &Crypto{deks: deks, current: current}, nil
}

// Encrypt seals plaintext with the current DEK. label binds the ciphertext to
// its column (AES-GCM additional data) so a value cannot be transplanted between
// fields. Returns the envelope as JSON bytes for a TEXT/BYTEA column.
func (c *Crypto) Encrypt(plaintext []byte, label string) ([]byte, error) {
	gcm, err := c.gcm(c.current)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	ct := gcm.Seal(nil, nonce, plaintext, []byte(label))
	return json.Marshal(envelope{
		V:     envelopeVersion,
		DEKID: c.current,
		Nonce: base64.StdEncoding.EncodeToString(nonce),
		CT:    base64.StdEncoding.EncodeToString(ct),
	})
}

// Decrypt opens an envelope produced by Encrypt. label must match the value
// passed to Encrypt or GCM authentication fails.
func (c *Crypto) Decrypt(blob []byte, label string) ([]byte, error) {
	var e envelope
	if err := json.Unmarshal(blob, &e); err != nil {
		return nil, fmt.Errorf("crypto: not an envelope: %w", err)
	}
	if e.V != envelopeVersion {
		return nil, fmt.Errorf("crypto: unsupported envelope version %d", e.V)
	}
	gcm, err := c.gcm(e.DEKID)
	if err != nil {
		return nil, err
	}
	nonce, err := base64.StdEncoding.DecodeString(e.Nonce)
	if err != nil {
		return nil, fmt.Errorf("crypto: bad nonce: %w", err)
	}
	ct, err := base64.StdEncoding.DecodeString(e.CT)
	if err != nil {
		return nil, fmt.Errorf("crypto: bad ciphertext: %w", err)
	}
	pt, err := gcm.Open(nil, nonce, ct, []byte(label))
	if err != nil {
		return nil, fmt.Errorf("crypto: decrypt failed: %w", err)
	}
	return pt, nil
}

func (c *Crypto) gcm(dekID string) (cipher.AEAD, error) {
	key, ok := c.deks[dekID]
	if !ok {
		return nil, fmt.Errorf("crypto: unknown dek_id %q", dekID)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// IsEnvelope reports whether blob looks like an Encrypt output. Used for
// dual-read: a legacy plaintext value (a raw JWT string, or a `{"webhook_url":…}`
// config blob) returns false and is read as-is; an envelope returns true and is
// decrypted.
func IsEnvelope(blob []byte) bool {
	var e envelope
	if err := json.Unmarshal(blob, &e); err != nil {
		return false
	}
	return e.V == envelopeVersion && e.DEKID != "" && e.CT != ""
}
