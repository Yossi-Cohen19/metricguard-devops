package middleware

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func callAuth(pool *pgxpool.Pool, key string) *httptest.ResponseRecorder {
	sink := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	h := LicenseAuth(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))(sink)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/license/info", nil)
	if key != "" {
		req.Header.Set("X-License-Key", key)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// Item 4 (UX): LicenseAuth must distinguish "key not found" (401) from a
// transient DB failure (503) — a DB blip should not look like a bad credential
// to the CLI.
func TestLicenseAuth_DBErrorVsNotFound(t *testing.T) {
	pool := reservationTestPool(t)

	// Unknown key against a healthy DB → pgx.ErrNoRows → 401.
	if rec := callAuth(pool, "mg_nonexistent_key_abc123xyz"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unknown key: got %d, want 401", rec.Code)
	}

	// A non-ErrNoRows DB failure → 503. Closing the pool makes QueryRow fail
	// with a "closed pool" error (not ErrNoRows).
	pool.Close()
	if rec := callAuth(pool, "mg_anything"); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("closed-pool DB error: got %d, want 503", rec.Code)
	}
}
