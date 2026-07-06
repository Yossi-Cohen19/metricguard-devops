package middleware

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	chimw "github.com/go-chi/chi/v5/middleware"

	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/metrics"
)

// auditedPaths defines which routes produce audit log entries.
//
// G1-12: every security-sensitive or financially-sensitive mutation
// must produce a structured `audit` log entry so SOC-2 Type II
// reviewers can answer "who suppressed which findings on which date"
// from one place. The S28 sweep added the three webhook / provision /
// regenerate paths; S29 adds the remaining business-action mutations
// and every admin read. matchAuditPath is prefix-based, so a single
// `GET /api/v1/admin/` entry covers every admin sub-route.
var auditedPaths = map[string]string{
	"POST /api/v1/license/validate":         "license.validate",
	"POST /api/v1/license/regenerate":       "license.regenerate",
	"POST /api/v1/sarif/upload":             "sarif.upload",
	"POST /api/v1/billing/checkout":         "billing.checkout",
	"POST /api/v1/billing/portal":           "billing.portal",
	"POST /api/v1/billing/credits/checkout": "billing.credits_checkout",
	"POST /api/v1/webhooks/stripe":          "billing.webhook",
	"POST /api/v1/orgs/provision":           "org.provision",
	"POST /api/v1/orgs/self-provision":      "org.self_provision",
	"POST /api/v1/credits/reserve":          "credits.reserve",
	"POST /api/v1/credits/complete":         "credits.complete",
	"POST /api/v1/credits/release":          "credits.release",
	"POST /api/v1/coupons/redeem":           "coupons.redeem",
	"POST /api/v1/baselines":                "baselines.upload",
	"POST /api/v1/policies/results":         "policies.upload",
	"DELETE /api/v1/policies/results":       "policies.clear_history",
	"PATCH /api/v1/findings/bulk":           "findings.bulk_update",
	"PATCH /api/v1/org/settings":            "org.settings_update",
	"POST /api/v1/findings/":                "findings.jira", // POST .../jira sub-route
	"PUT /api/v1/integrations/":             "integrations.toggle",
	"GET /api/v1/admin/":                    "admin.read",
	// Phase 5 Batch D — founder mutations. The admin_audit_log table is the
	// authoritative record (actor/reason/before/after); this is a cheap
	// access-log second channel covering every POST /admin/* mutation.
	"POST /api/v1/admin/": "admin.write",
}

// AuditLog is middleware that emits structured audit log entries for
// security-sensitive and admin actions. Designed for SOC2 compliance.
//
// Audit batch rank=28 — this is also the single integration point for the
// HTTP RED metrics (metricguard_http_requests_total /
// metricguard_http_request_duration_seconds). The audit action acts as the
// bounded `route` label, so dynamic ids in `/api/v1/admin/orgs/{org_id}`
// cannot inflate the series count: only paths in the auditedPaths map are
// recorded.
func AuditLog(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()

			// Check if this path is audited
			routeKey := r.Method + " " + r.URL.Path
			action, audited := matchAuditPath(routeKey)
			if !audited {
				next.ServeHTTP(w, r)
				return
			}

			// Wrap response writer to capture status code
			ww := chimw.NewWrapResponseWriter(w, r.ProtoMajor)

			// rank=75: pre-allocate the AdminGuard sink so a rejected admin
			// attempt downstream can leave the SafePrefix(X-Admin-User-ID)
			// here for the audit line to pick up after the chain returns.
			// Filled in only when AdminGuard's failure branch ran;
			// otherwise the empty string is logged.
			ctxWithSink, adminAttempted := WithAdminAttemptedIDSink(r.Context())
			r = r.WithContext(ctxWithSink)

			next.ServeHTTP(ww, r)

			duration := time.Since(start)
			status := ww.Status()

			// RED metrics — partitioned by method + bounded action +
			// status code so cardinality stays predictable. Done before
			// the audit log so a slog panic can never starve the
			// counters of the truth.
			metrics.HTTPRequestsTotal.WithLabelValues(r.Method, action, strconv.Itoa(status)).Inc()
			metrics.HTTPRequestDuration.WithLabelValues(r.Method, action).Observe(duration.Seconds())

			// Extract org context if available
			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)

			log.Info("audit",
				slog.Group("event",
					slog.String("action", action),
					slog.String("method", r.Method),
					slog.String("path", r.URL.Path),
					slog.Int("status", status),
					slog.Duration("duration", duration),
				),
				slog.Group("actor",
					slog.String("ip", r.RemoteAddr),
					slog.String("user_agent", r.UserAgent()),
					slog.String("org_id", orgID),
					slog.String("license_key_prefix", SafePrefix(r.Header.Get("X-License-Key"))),
					slog.String("admin_user_id_prefix", *adminAttempted),
				),
				slog.Group("request",
					slog.String("request_id", chimw.GetReqID(r.Context())),
					slog.Int64("response_bytes", int64(ww.BytesWritten())),
				),
			)
		})
	}
}

func matchAuditPath(routeKey string) (string, bool) {
	for pattern, action := range auditedPaths {
		if strings.HasPrefix(routeKey, pattern) {
			return action, true
		}
	}
	return "", false
}
