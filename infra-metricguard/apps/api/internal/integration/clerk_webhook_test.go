package integration

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"strconv"
	"testing"
	"time"
)

// sign produces a valid svix-signature header value for the given
// payload, using the same encoding rules as VerifyClerkWebhook.
func sign(t *testing.T, secret, msgID, ts, body string) string {
	t.Helper()
	key, err := decodeSecret(secret)
	if err != nil {
		t.Fatalf("decode secret: %v", err)
	}
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(msgID + "." + ts + "." + body))
	return "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func TestVerifyClerkWebhook_HappyPath(t *testing.T) {
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("test-secret-bytes"))
	body := []byte(`{"type":"organization.created","data":{"id":"org_abc","name":"Acme"}}`)
	msgID := "msg_test_001"
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	sigVal := sign(t, secret, msgID, ts, string(body))

	h := http.Header{}
	h.Set("svix-id", msgID)
	h.Set("svix-timestamp", ts)
	h.Set("svix-signature", sigVal)

	if err := VerifyClerkWebhook(h, body, secret); err != nil {
		t.Fatalf("expected nil error, got %v", err)
	}
}

func TestVerifyClerkWebhook_MissingHeaders(t *testing.T) {
	if err := VerifyClerkWebhook(http.Header{}, []byte("{}"), "whsec_xx"); !errors.Is(err, ErrWebhookUnsigned) {
		t.Fatalf("expected ErrWebhookUnsigned, got %v", err)
	}
}

func TestVerifyClerkWebhook_TamperedBody(t *testing.T) {
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("test-secret-bytes"))
	body := []byte(`{"type":"organization.created","data":{"id":"org_abc"}}`)
	msgID := "msg_002"
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	sigVal := sign(t, secret, msgID, ts, string(body))

	h := http.Header{}
	h.Set("svix-id", msgID)
	h.Set("svix-timestamp", ts)
	h.Set("svix-signature", sigVal)

	tampered := []byte(`{"type":"organization.created","data":{"id":"org_attacker"}}`)
	if err := VerifyClerkWebhook(h, tampered, secret); !errors.Is(err, ErrWebhookSignatureMismatch) {
		t.Fatalf("expected ErrWebhookSignatureMismatch, got %v", err)
	}
}

func TestVerifyClerkWebhook_OldTimestamp(t *testing.T) {
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("test-secret-bytes"))
	body := []byte(`{}`)
	msgID := "msg_003"
	ts := strconv.FormatInt(time.Now().Add(-10*time.Minute).Unix(), 10)
	sigVal := sign(t, secret, msgID, ts, string(body))

	h := http.Header{}
	h.Set("svix-id", msgID)
	h.Set("svix-timestamp", ts)
	h.Set("svix-signature", sigVal)

	if err := VerifyClerkWebhook(h, body, secret); !errors.Is(err, ErrWebhookExpired) {
		t.Fatalf("expected ErrWebhookExpired, got %v", err)
	}
}

func TestVerifyClerkWebhook_WrongSecret(t *testing.T) {
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("test-secret-bytes"))
	otherSecret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("attacker-secret"))
	body := []byte(`{"a":1}`)
	msgID := "msg_004"
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	sigVal := sign(t, otherSecret, msgID, ts, string(body))

	h := http.Header{}
	h.Set("svix-id", msgID)
	h.Set("svix-timestamp", ts)
	h.Set("svix-signature", sigVal)

	if err := VerifyClerkWebhook(h, body, secret); !errors.Is(err, ErrWebhookSignatureMismatch) {
		t.Fatalf("expected ErrWebhookSignatureMismatch, got %v", err)
	}
}

func TestVerifyClerkWebhook_MultipleSignaturesAccepted(t *testing.T) {
	secret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("test-secret-bytes"))
	otherSecret := "whsec_" + base64.StdEncoding.EncodeToString([]byte("rotated-old-secret"))
	body := []byte(`{}`)
	msgID := "msg_005"
	ts := strconv.FormatInt(time.Now().Unix(), 10)

	// Header contains both an old (rotated) and a current signature —
	// the current one verifies.
	sigOld := sign(t, otherSecret, msgID, ts, string(body))
	sigCur := sign(t, secret, msgID, ts, string(body))

	h := http.Header{}
	h.Set("svix-id", msgID)
	h.Set("svix-timestamp", ts)
	h.Set("svix-signature", sigOld+" "+sigCur)

	if err := VerifyClerkWebhook(h, body, secret); err != nil {
		t.Fatalf("expected nil error with rotated signatures, got %v", err)
	}
}

func TestVerifyClerkWebhook_EmptySecret(t *testing.T) {
	h := http.Header{}
	h.Set("svix-id", "x")
	h.Set("svix-timestamp", "1")
	h.Set("svix-signature", "v1,zzz")
	if err := VerifyClerkWebhook(h, []byte("{}"), ""); err == nil {
		t.Fatalf("expected error for empty secret, got nil")
	}
}
