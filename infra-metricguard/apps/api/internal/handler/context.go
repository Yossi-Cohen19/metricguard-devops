package handler

import (
	"encoding/json"
	"net/http"
)

type contextKey string

const (
	orgIDKey         contextKey = "org_id"
	reservationIDKey contextKey = "reservation_id"
)

// OrgIDKey returns the context key used to store org_id.
func OrgIDKey() contextKey { return orgIDKey }

// ReservationIDKey returns the context key used to thread a credit
// reservation through `RequireCreditOrPro` to the SARIF handler.
func ReservationIDKey() contextKey { return reservationIDKey }

// decodeJSON reads and decodes JSON from the request body.
func decodeJSON(r *http.Request, v any) error {
	return json.NewDecoder(r.Body).Decode(v)
}
