package handler

import (
	"encoding/json"
	"net/http"
)

type contextKey string

const (
	orgIDKey         contextKey = "org_id"
	reservationIDKey contextKey = "reservation_id"
	// uploadReceiptIDKey is set after RequireCreditOrPro validates an
	// already-paid receipt. SARIFHandler consumes it in the same transaction as
	// report storage, so a pre-storage crash cannot strand a redeemed receipt.
	uploadReceiptIDKey contextKey = "upload_receipt_id"
	// uploadMeteredKey marks a standalone Credits upload. The handler performs
	// the charge atomically with durable report storage.
	uploadMeteredKey contextKey = "upload_metered"
	// uploadIdempotencyOwnerKey identifies the current durable owner of an
	// idempotent upload attempt. Handler writes must match this opaque token so
	// a stale worker cannot finalize or clear a newer attempt.
	uploadIdempotencyOwnerKey contextKey = "upload_idempotency_owner"
	// tierKey was historically defined in middleware/tier.go under a
	// different unexported type (`middleware.tierContextKey`). Because
	// Go context.WithValue keys are compared by type-identity, not
	// string equality, the lookup at handler/sarif.go used to silently
	// miss every time — Enterprise uploads stayed capped at the 10 MB
	// free-tier limit (G1-01). The key now lives in the consumer
	// package so the middleware writer and the SARIF handler reader
	// share one identity.
	tierKey contextKey = "tier"
)

// OrgIDKey returns the context key used to store org_id.
func OrgIDKey() contextKey { return orgIDKey }

// ReservationIDKey returns the context key used to thread a credit
// reservation through `RequireCreditOrPro` to the SARIF handler.
func ReservationIDKey() contextKey { return reservationIDKey }

// UploadReceiptIDKey returns the context key used to thread a validated
// already-paid upload receipt through `RequireCreditOrPro` to the SARIF handler.
func UploadReceiptIDKey() contextKey { return uploadReceiptIDKey }

// UploadMeteredKey returns the context key used to request one atomic
// standalone-upload credit charge at durable report storage.
func UploadMeteredKey() contextKey { return uploadMeteredKey }

// UploadIdempotencyOwnerKey returns the context key used to carry the opaque
// durable-attempt owner from the upload gate to the SARIF handler.
func UploadIdempotencyOwnerKey() contextKey { return uploadIdempotencyOwnerKey }

// TierKey returns the context key used to store the caller's tier
// ("free" | "pro" | "enterprise" | "credits" | "basic"). The
// `middleware.ProGuard` middleware writes this; handlers read it.
func TierKey() contextKey { return tierKey }

// decodeJSON reads and decodes JSON from the request body.
func decodeJSON(r *http.Request, v any) error {
	return json.NewDecoder(r.Body).Decode(v)
}
