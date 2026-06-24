package handler

import (
	"errors"
	"fmt"

	"github.com/metricguard/api/internal/crypto"
)

// Secret-at-rest dual-read/dual-write helpers shared by the license, billing,
// integrations, onboarding, and SARIF handlers (B-1). The license JWT and the
// per-tenant integration config are envelope-encrypted; these helpers keep the
// dual-read window safe (a row written before the 020 migration is still
// plaintext and is read as-is) and bind each ciphertext to its column via the
// AES-GCM label.
// LabelJWT / LabelConfig are the AES-GCM additional-data labels that bind each
// ciphertext to its column. Exported so the startup backfill (package main)
// seals legacy rows with the exact same label the handlers decrypt with.
const (
	LabelJWT    = "jwt_token"
	LabelConfig = "integration_config"
)

var errConfigDecryptFailed = errors.New("encrypted integration config could not be decrypted")

// decodeJWT returns the plaintext license JWT for a row, preferring the
// encrypted column (jwt_token_enc) and falling back to the legacy plaintext
// jwt_token for pre-migration rows.
func decodeJWT(cr *crypto.Crypto, enc []byte, plain string) string {
	if cr != nil && len(enc) > 0 {
		if pt, err := cr.Decrypt(enc, LabelJWT); err == nil {
			return string(pt)
		}
		// Defensive: fall through to any legacy plaintext on a decrypt error
		// (e.g. a row mid-rotation) rather than losing the JTI.
	}
	return plain
}

// encodeJWT seals a license JWT for the jwt_token_enc column. Writers also set
// the legacy jwt_token column to ” so no new plaintext JWT lands at rest.
func encodeJWT(cr *crypto.Crypto, jwt string) ([]byte, error) {
	return cr.Encrypt([]byte(jwt), LabelJWT)
}

// decodeConfig returns the plaintext integration-config JSON for a row,
// preferring the encrypted column (config_enc) and falling back to the legacy
// plaintext config JSONB for pre-migration rows. Always returns valid JSON.
func decodeConfig(cr *crypto.Crypto, enc, plain []byte) []byte {
	if cr != nil && len(enc) > 0 {
		if pt, err := cr.Decrypt(enc, LabelConfig); err == nil {
			return pt
		}
	}
	if len(plain) > 0 {
		return plain
	}
	return []byte("{}")
}

// decodeConfigStrict is for write paths that merge partial updates into an
// existing config. If an encrypted config exists but cannot be decrypted, the
// caller must fail closed instead of treating it as "{}" and wiping preserved
// fields on the next write.
func decodeConfigStrict(cr *crypto.Crypto, enc, plain []byte) ([]byte, error) {
	if len(enc) > 0 {
		if cr == nil {
			return nil, errConfigDecryptFailed
		}
		pt, err := cr.Decrypt(enc, LabelConfig)
		if err != nil {
			return nil, fmt.Errorf("%w: %v", errConfigDecryptFailed, err)
		}
		return pt, nil
	}
	if len(plain) > 0 {
		return plain, nil
	}
	return []byte("{}"), nil
}

// encodeConfig seals an integration-config JSON blob for the config_enc column.
// Writers also set the legacy config column to '{}' so no new plaintext secret
// lands at rest.
func encodeConfig(cr *crypto.Crypto, raw []byte) ([]byte, error) {
	return cr.Encrypt(raw, LabelConfig)
}
