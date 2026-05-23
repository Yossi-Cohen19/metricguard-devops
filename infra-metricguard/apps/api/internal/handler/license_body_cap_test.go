package handler

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Item 5 (SEC): the public license endpoints cap the request body with
// MaxBytesReader, so an oversized payload is rejected (400) before it is
// buffered/decoded. The DB is never reached on this path, so a nil pool is safe.
func TestLicenseBodyCap(t *testing.T) {
	h := NewLicenseHandler(nil, slog.New(slog.NewTextHandler(io.Discard, nil)), nil, nil, nil)

	// A JSON body well over the 4 KiB cap.
	big := `{"license_key":"` + strings.Repeat("A", maxLicenseBodyBytes+1024) + `"}`

	for _, tc := range []struct {
		name    string
		handler http.HandlerFunc
	}{
		{"validate", h.Validate},
		{"refresh", h.Refresh},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/license/"+tc.name, bytes.NewReader([]byte(big)))
			rec := httptest.NewRecorder()
			tc.handler(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("oversized body: got status %d, want 400", rec.Code)
			}
		})
	}
}
