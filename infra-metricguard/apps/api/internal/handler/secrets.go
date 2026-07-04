package handler

import (
	"errors"
	"fmt"

	"github.com/metricguard/api/internal/crypto"
)

// Secret-at-rest helpers shared by the license, billing, integrations,
// onboarding, and SARIF handlers (B-1). The license JWT and the per-tenant
// integration config are envelope-encrypted; these helpers bind each ciphertext
// to its column via the AES-GCM label.
// LabelJWT / LabelConfig are the AES-GCM additional-data labels that bind each
// ciphertext to its column. Exported so the startup backfill (package main)
// seals legacy rows with the exact same label the handlers decrypt with.
const (
	LabelJWT    = "jwt_token"
	LabelConfig = "integration_config"
)

var (
	errJWTDecryptFailed    = errors.New("encrypted license JWT could not be decrypted")
	errConfigDecryptFailed = errors.New("encrypted integration config could not be decrypted")
)

// decodeJWT returns the plaintext license JWT from jwt_token_enc. Missing or
// undecryptable ciphertext is an error: migration 036 removes the legacy
// plaintext column, so there is no safe fallback.
func decodeJWT(cr *crypto.Crypto, enc []byte) (string, error) {
	if cr == nil || len(enc) == 0 {
		return "", errJWTDecryptFailed
	}
	pt, err := cr.Decrypt(enc, LabelJWT)
	if err != nil {
		return "", fmt.Errorf("%w: %v", errJWTDecryptFailed, err)
	}
	return string(pt), nil
}

// encodeJWT seals a license JWT for the jwt_token_enc column.
func encodeJWT(cr *crypto.Crypto, jwt string) ([]byte, error) {
	return cr.Encrypt([]byte(jwt), LabelJWT)
}

// decodeConfig returns the plaintext integration-config JSON from config_enc.
// Read-only display/export paths degrade to "{}" when the encrypted value is
// absent or undecryptable; write paths use decodeConfigStrict and fail closed.
func decodeConfig(cr *crypto.Crypto, enc []byte) []byte {
	if cr != nil && len(enc) > 0 {
		if pt, err := cr.Decrypt(enc, LabelConfig); err == nil {
			return pt
		}
	}
	return []byte("{}")
}

// decodeConfigStrict is for write paths that merge partial updates into an
// existing config. Missing or undecryptable ciphertext fails closed instead of
// treating the row as "{}" and wiping preserved fields on the next write.
func decodeConfigStrict(cr *crypto.Crypto, enc []byte) ([]byte, error) {
	if cr == nil || len(enc) == 0 {
		return nil, errConfigDecryptFailed
	}
	pt, err := cr.Decrypt(enc, LabelConfig)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", errConfigDecryptFailed, err)
	}
	return pt, nil
}

// encodeConfig seals an integration-config JSON blob for the config_enc column.
func encodeConfig(cr *crypto.Crypto, raw []byte) ([]byte, error) {
	return cr.Encrypt(raw, LabelConfig)
}
