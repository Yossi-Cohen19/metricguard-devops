// Audit batch rank=28 (R934-followup infra-metricguard audit, HIGH).
//
// Prometheus metric definitions. Registered on the default registry via
// promauto so an `import _` from main.go is enough to make them visible
// to promhttp.Handler(). Two design rules keep cardinality bounded:
//
//  1. RED metrics use the audited-path `action` (license.validate,
//     sarif.upload, …) as the route label rather than the raw r.URL.Path,
//     so dynamic ids in `/api/v1/admin/orgs/{org_id}` cannot explode the
//     series count.
//  2. Domain counters key on closed enums Stripe / the handler already
//     emit (event.Type, outcome strings, tier names).
//
// The /metrics endpoint is served on a separate listener (Yossi's option
// A, 2026-06-03) bound to a cluster-internal port so the public Ingress
// never exposes it. NetworkPolicy / scraper wiring lands when the
// monitoring stack is deployed; until then the metrics are produced but
// unscraped.

package metrics

import (
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

// HTTPRequestsTotal counts every audited request by method, action
// (the bounded route label from middleware/audit.go's auditedPaths
// map), and status code. The audit middleware is the only emitter.
var HTTPRequestsTotal = promauto.NewCounterVec(
	prometheus.CounterOpts{
		Namespace: "metricguard",
		Subsystem: "http",
		Name:      "requests_total",
		Help:      "Total HTTP requests served, partitioned by method, route (audit action) and status code.",
	},
	[]string{"method", "route", "status"},
)

// HTTPRequestDuration observes request latency in seconds, partitioned
// the same way as HTTPRequestsTotal. Buckets cover the dashboard read /
// SARIF upload / Stripe webhook profile observed in staging (single-
// digit ms to a couple seconds).
var HTTPRequestDuration = promauto.NewHistogramVec(
	prometheus.HistogramOpts{
		Namespace: "metricguard",
		Subsystem: "http",
		Name:      "request_duration_seconds",
		Help:      "HTTP request duration in seconds, partitioned by method and route (audit action).",
		Buckets:   []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
	},
	[]string{"method", "route"},
)

// StripeWebhookTotal counts billing.Webhook deliveries by event.Type
// (closed Stripe enum) and outcome (closed handler enum: success,
// duplicate, bad_signature, read_error, db_unavailable,
// idempotency_error, handler_error, commit_error, unhandled).
var StripeWebhookTotal = promauto.NewCounterVec(
	prometheus.CounterOpts{
		Namespace: "metricguard",
		Subsystem: "stripe",
		Name:      "webhook_total",
		Help:      "Stripe webhook deliveries, partitioned by event type and outcome.",
	},
	[]string{"event_type", "outcome"},
)

// SARIFUploadTotal counts SARIFHandler.Upload calls by tier (closed
// license enum) and outcome (closed handler enum: success,
// payload_too_large, decode_error, missing_fields, marshal_error,
// no_org, storage_error, parse_error).
var SARIFUploadTotal = promauto.NewCounterVec(
	prometheus.CounterOpts{
		Namespace: "metricguard",
		Subsystem: "sarif",
		Name:      "upload_total",
		Help:      "SARIF uploads served, partitioned by tier and outcome.",
	},
	[]string{"tier", "outcome"},
)

// SARIFUploadDuration observes SARIFHandler.Upload wall-clock latency in
// seconds. Buckets stretch further than the generic HTTP histogram —
// Enterprise uploads can be 30+s on 50 MiB SARIFs with hundreds of
// thousands of findings.
var SARIFUploadDuration = promauto.NewHistogramVec(
	prometheus.HistogramOpts{
		Namespace: "metricguard",
		Subsystem: "sarif",
		Name:      "upload_duration_seconds",
		Help:      "SARIF upload wall-clock duration in seconds, partitioned by tier.",
		Buckets:   []float64{0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120},
	},
	[]string{"tier"},
)
