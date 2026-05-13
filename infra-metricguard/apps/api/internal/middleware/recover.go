package middleware

import (
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
)

// MaskedRecoverer is a panic-recovery middleware that routes the
// panic and stack trace through the supplied slog.Logger (which the
// caller wraps in MaskingHandler) instead of writing the raw stack to
// os.Stderr the way chimw.Recoverer does. Without this, a panic whose
// stack frame happens to contain a Stripe secret, license key, or
// customer source-code excerpt would land in stderr un-redacted —
// bypassing the only line of defence the platform has against
// accidental secret leakage in production logs.
//
// G1-22: replaces `chimw.Recoverer` in `cmd/server/main.go`. The
// response shape (500 + empty body) matches chi's default so any
// existing client behaviour is unaffected.
func MaskedRecoverer(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if rec := recover(); rec != nil {
					// http.ErrAbortHandler is chi's signal to abort
					// the handler without sending a response — preserve
					// that behaviour (and let the connection close).
					if rec == http.ErrAbortHandler {
						panic(rec)
					}
					log.Error("panic recovered",
						"panic", fmt.Sprintf("%v", rec),
						"path", r.URL.Path,
						"method", r.Method,
						"stack", string(debug.Stack()),
					)
					w.Header().Set("Content-Type", "application/json; charset=utf-8")
					w.WriteHeader(http.StatusInternalServerError)
					_, _ = w.Write([]byte(`{"error":"internal server error"}`))
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}
