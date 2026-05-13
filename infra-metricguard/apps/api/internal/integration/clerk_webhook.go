// Svix-style webhook signature verification for Clerk webhooks.
//
// Reference: https://docs.svix.com/receiving/verifying-payloads/how-manual
//
// Each incoming webhook carries three headers:
//   - svix-id        : opaque message id (also a replay-defence anchor)
//   - svix-timestamp : unix-seconds, used for replay window enforcement
//   - svix-signature : one or more space-separated "v1,<base64>" entries
//
// The signed payload is: "{svix-id}.{svix-timestamp}.{body}"
//
// The shared secret is a string of the form "whsec_<base64>" issued by
// Clerk in its Dashboard. The HMAC is computed with the raw bytes that
// follow the "whsec_" prefix (the base64-decoded form), matching Svix's
// reference implementation.
//
// Implementation is stdlib-only — no svix-go dependency.
package integration

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// MaxWebhookAge is the replay window for Svix webhooks. Svix recommends
// 5 minutes — older signed payloads are rejected to bound replay risk.
const MaxWebhookAge = 5 * time.Minute

// ErrWebhookUnsigned is returned when the request lacks Svix headers.
var ErrWebhookUnsigned = errors.New("webhook: missing Svix headers")

// ErrWebhookExpired is returned when the signed timestamp is outside the
// replay window. Includes both past and future drift (>5 min in either
// direction).
var ErrWebhookExpired = errors.New("webhook: signed timestamp outside replay window")

// ErrWebhookSignatureMismatch is returned when no signature entry in
// svix-signature matches the computed HMAC. Constant-time comparison is
// used against each candidate to bound timing-side-channel leakage.
var ErrWebhookSignatureMismatch = errors.New("webhook: signature mismatch")

// VerifyClerkWebhook performs Svix HMAC-SHA256 verification on a Clerk
// webhook payload. The secret is the Clerk Dashboard signing secret
// (format: "whsec_<base64>"). Returns nil iff the request is fresh and
// the signature verifies against at least one of the space-separated
// entries in svix-signature.
//
// The body must be the exact bytes read from the request body; do not
// re-marshal JSON or trim whitespace before calling, or HMAC will fail.
func VerifyClerkWebhook(headers http.Header, body []byte, secret string) error {
	if secret == "" {
		return errors.New("webhook: signing secret not configured")
	}

	msgID := headers.Get("svix-id")
	msgTimestamp := headers.Get("svix-timestamp")
	msgSignature := headers.Get("svix-signature")

	if msgID == "" || msgTimestamp == "" || msgSignature == "" {
		return ErrWebhookUnsigned
	}

	// Replay-window check before any HMAC work — bounds CPU spent on
	// stale or attacker-supplied timestamps.
	ts, err := strconv.ParseInt(msgTimestamp, 10, 64)
	if err != nil {
		return fmt.Errorf("webhook: invalid svix-timestamp: %w", err)
	}
	now := time.Now().Unix()
	if delta := now - ts; delta > int64(MaxWebhookAge.Seconds()) || delta < -int64(MaxWebhookAge.Seconds()) {
		return ErrWebhookExpired
	}

	// Decode the "whsec_..." secret into raw HMAC key bytes.
	keyBytes, err := decodeSecret(secret)
	if err != nil {
		return fmt.Errorf("webhook: decode secret: %w", err)
	}

	signedPayload := msgID + "." + msgTimestamp + "." + string(body)
	mac := hmac.New(sha256.New, keyBytes)
	mac.Write([]byte(signedPayload))
	expectedSig := mac.Sum(nil)
	expectedB64 := base64.StdEncoding.EncodeToString(expectedSig)

	// svix-signature can contain multiple space-separated entries, each
	// prefixed with a version tag (e.g. "v1,<base64> v1,<base64>"). Svix
	// uses this to support key rotation — accept the request if any
	// entry matches the computed signature.
	for _, entry := range strings.Split(msgSignature, " ") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		parts := strings.SplitN(entry, ",", 2)
		if len(parts) != 2 || parts[0] != "v1" {
			continue
		}
		if hmac.Equal([]byte(parts[1]), []byte(expectedB64)) {
			return nil
		}
	}

	return ErrWebhookSignatureMismatch
}

// decodeSecret strips the "whsec_" prefix and base64-decodes the
// remainder. A secret without the prefix is treated as already-decoded
// raw bytes (dev mode).
func decodeSecret(secret string) ([]byte, error) {
	const prefix = "whsec_"
	if strings.HasPrefix(secret, prefix) {
		return base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, prefix))
	}
	return []byte(secret), nil
}
