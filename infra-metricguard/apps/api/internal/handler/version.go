package handler

import (
	"net/http"
)

// VersionHandler returns the build-time-injected version string in
// plaintext. Public on purpose — the same string ships in the OCI image
// label / Helm Chart.yaml appVersion / kubectl image tag, so exposing
// it via HTTP carries no marginal disclosure risk and lets SREs answer
// "is the new build live?" with a single curl rather than `kubectl
// describe pod` (H4 audit Issue 8).
//
// `version` is passed in (rather than read from a package-level var) so
// the cmd/server `main.Version` ldflags-injected constant remains the
// single source of truth and unit tests can exercise the handler with
// arbitrary fixture strings without mutating package globals.
func VersionHandler(version string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(version + "\n"))
	}
}
