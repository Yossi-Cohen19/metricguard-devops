package handler

import (
	"encoding/json"
	"net/http"
)

type contextKey string

const (
	orgIDKey         contextKey = "org_id"
	reservationIDKey contextKey = "reservation_id"
	// uploadReceiptIDKey is set by RequireCreditOrPro after it atomically
	// redeems an already-paid scan receipt. SARIFHandler.Upload restores that
	// receipt to pending if the upload fails before the report is durably
	// stored, mirroring the gate-billed reservation refund path.
	uploadReceiptIDKey contextKey = "upload_receipt_id"
	// reservationBilledKey is set true by RequireCreditOrPro when it has
	// ALREADY atomically claimed + deducted the credit for a CLI-supplied
	// reservation at the gate (the race-safe path). When set, the SARIF
	// handler must NOT complete the reservation again, and must refund —
	// not release — the credit if the upload fails before the report is
	// durably stored.
	reservationBilledKey contextKey = "reservation_billed"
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

// UploadReceiptIDKey returns the context key used to thread a redeemed
// already-paid upload receipt through `RequireCreditOrPro` to the SARIF handler.
func UploadReceiptIDKey() contextKey { return uploadReceiptIDKey }

// ReservationBilledKey returns the context key set by RequireCreditOrPro when
// the credit for a CLI-supplied reservation was already claimed + deducted at
// the gate (race-safe path). The SARIF handler reads it to skip re-completion
// and to refund (not release) on pre-storage failure.
func ReservationBilledKey() contextKey { return reservationBilledKey }

// TierKey returns the context key used to store the caller's tier
// ("free" | "pro" | "enterprise" | "credits" | "basic"). The
// `middleware.ProGuard` middleware writes this; handlers read it.
func TierKey() contextKey { return tierKey }

// decodeJSON reads and decodes JSON from the request body.
func decodeJSON(r *http.Request, v any) error {
	return json.NewDecoder(r.Body).Decode(v)
}
