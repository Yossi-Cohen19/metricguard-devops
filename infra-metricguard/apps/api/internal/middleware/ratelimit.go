// Tiny in-memory IP rate limiter for the provisioning surface (G3-10).
//
// Use only on routes where a process-local counter is sufficient. The
// limiter is keyed by client IP (X-Forwarded-For aware via chi's RealIP
// middleware, which is applied at the router root). A single-process
// limit is enough here because Clerk webhooks are delivered to a single
// pod by the LB; if we later move to a multi-pod fleet for /orgs/* we
// can hoist this into Redis / WAF — current scale is well below the
// 10/min/IP cap.
//
// No external dependency: stdlib `sync` + `time` only.
package middleware

import (
	"net/http"
	"strings"
	"sync"
	"time"
)

// IPRateLimiter is a thread-safe sliding-window counter keyed by IP.
type IPRateLimiter struct {
	mu       sync.Mutex
	hits     map[string][]time.Time
	limit    int
	window   time.Duration
	maxIPs   int
	lastSwep time.Time
}

// NewIPRateLimiter creates a limiter that allows up to `limit` hits per
// `window` per client IP. The maxIPs cap bounds memory growth — when
// the map exceeds the cap, the limiter sweeps stale entries.
func NewIPRateLimiter(limit int, window time.Duration) *IPRateLimiter {
	return &IPRateLimiter{
		hits:   make(map[string][]time.Time),
		limit:  limit,
		window: window,
		maxIPs: 10_000,
	}
}

// Allow reports whether an additional hit for `ip` is permitted. On true
// the hit is recorded; on false it is not (so a 429 response does not
// itself count toward the budget).
func (l *IPRateLimiter) Allow(ip string) bool {
	now := time.Now()
	cutoff := now.Add(-l.window)

	l.mu.Lock()
	defer l.mu.Unlock()

	// Periodic sweep to bound memory.
	if len(l.hits) > l.maxIPs || now.Sub(l.lastSwep) > 10*time.Minute {
		for k, ts := range l.hits {
			pruned := pruneBefore(ts, cutoff)
			if len(pruned) == 0 {
				delete(l.hits, k)
			} else {
				l.hits[k] = pruned
			}
		}
		l.lastSwep = now
	}

	pruned := pruneBefore(l.hits[ip], cutoff)
	if len(pruned) >= l.limit {
		l.hits[ip] = pruned
		return false
	}
	l.hits[ip] = append(pruned, now)
	return true
}

func pruneBefore(ts []time.Time, cutoff time.Time) []time.Time {
	if len(ts) == 0 {
		return ts
	}
	i := 0
	for ; i < len(ts); i++ {
		if ts[i].After(cutoff) {
			break
		}
	}
	if i == 0 {
		return ts
	}
	out := make([]time.Time, len(ts)-i)
	copy(out, ts[i:])
	return out
}

// RateLimitByIP returns a chi-compatible middleware that gates inbound
// requests by the limiter's allow rule. Refuses with 429.
func RateLimitByIP(l *IPRateLimiter) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ip := clientIP(r)
			if !l.Allow(ip) {
				w.Header().Set("Retry-After", "60")
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"error":"rate limit exceeded"}`))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func clientIP(r *http.Request) string {
	// chi's RealIP middleware promotes X-Forwarded-For / X-Real-IP into
	// r.RemoteAddr. Trim the optional port.
	host := r.RemoteAddr
	if i := strings.LastIndex(host, ":"); i > 0 {
		host = host[:i]
	}
	return host
}
