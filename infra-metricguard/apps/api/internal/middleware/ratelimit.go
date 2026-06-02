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
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/metricguard/api/internal/handler"
)

// IPRateLimiter is a thread-safe sliding-window counter keyed by IP.
type IPRateLimiter struct {
	mu            sync.Mutex
	hits          map[string][]time.Time
	limit         int
	window        time.Duration
	maxIPs        int
	sweepInterval time.Duration
	lastSwep      time.Time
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
		// G3R2-06: sweep on the window cadence (min 1 min) so a spray of
		// distinct/spoofed IPs cannot accumulate in the map for up to 10
		// minutes between sweeps. Stale per-IP slices are also pruned on
		// every Allow (below), so the map only holds active keys.
		sweepInterval: maxDuration(window, time.Minute),
	}
}

func maxDuration(a, b time.Duration) time.Duration {
	if a > b {
		return a
	}
	return b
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
	if len(l.hits) > l.maxIPs || now.Sub(l.lastSwep) > l.sweepInterval {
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

// OrgRateLimiter is a sliding-window counter keyed by org_id (set by
// LicenseAuth). Used for authenticated read-heavy endpoints where per-IP
// limits are too coarse — multiple users behind a corporate egress can
// share an IP, and the org_id is the contractual quota carrier.
//
// Audit batch rank=13.
type OrgRateLimiter struct {
	mu            sync.Mutex
	hits          map[string][]time.Time
	limit         int
	window        time.Duration
	maxOrgs       int
	sweepInterval time.Duration
	lastSwep      time.Time
}

// NewOrgRateLimiter returns a per-org sliding-window limiter. Caller must
// install it AFTER middleware.LicenseAuth so the org_id is in context.
func NewOrgRateLimiter(limit int, window time.Duration) *OrgRateLimiter {
	return &OrgRateLimiter{
		hits:          make(map[string][]time.Time),
		limit:         limit,
		window:        window,
		maxOrgs:       10_000,
		sweepInterval: maxDuration(window, time.Minute),
	}
}

// Allow returns true and records a hit for `orgID` if it is under cap.
// Mirrors IPRateLimiter.Allow including the periodic-sweep memory bound.
func (l *OrgRateLimiter) Allow(orgID string) bool {
	now := time.Now()
	cutoff := now.Add(-l.window)

	l.mu.Lock()
	defer l.mu.Unlock()

	if len(l.hits) > l.maxOrgs || now.Sub(l.lastSwep) > l.sweepInterval {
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

	pruned := pruneBefore(l.hits[orgID], cutoff)
	if len(pruned) >= l.limit {
		l.hits[orgID] = pruned
		return false
	}
	l.hits[orgID] = append(pruned, now)
	return true
}

// RateLimitByOrg returns a chi-compatible middleware that gates the request
// by the org-keyed limiter. Must run AFTER LicenseAuth so r.Context()
// already carries the orgIDKey value. Requests with no org context (which
// should not occur under LicenseAuth) fall through with 401.
func RateLimitByOrg(l *OrgRateLimiter) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)
			if orgID == "" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"org context required"}`))
				return
			}
			if !l.Allow(orgID) {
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

// OrgInflightSemaphore bounds CONCURRENT in-flight requests per org for
// expensive endpoints. Audit batch rank=13 wires it on POST /sarif/upload —
// credit reservation bounds the count of uploads but not their concurrency,
// so a single org cannot consume the entire pgx pool / disk-I/O bandwidth
// by paying for many parallel uploads.
//
// Implementation: per-org integer counter. Acquire returns false when the
// org is at cap; the response middleware surfaces 429 with Retry-After. On
// success the request runs and Release decrements (deferred in the wrapper).
type OrgInflightSemaphore struct {
	mu       sync.Mutex
	inflight map[string]int
	limit    int
}

// NewOrgInflightSemaphore returns a per-org concurrency limiter. The map
// is sized lazily; release deletes the key when the counter drops to zero
// so memory is bounded by the number of orgs WITH active requests, not the
// number of orgs that have ever called.
func NewOrgInflightSemaphore(limit int) *OrgInflightSemaphore {
	return &OrgInflightSemaphore{
		inflight: make(map[string]int),
		limit:    limit,
	}
}

func (s *OrgInflightSemaphore) acquire(orgID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.inflight[orgID] >= s.limit {
		return false
	}
	s.inflight[orgID]++
	return true
}

func (s *OrgInflightSemaphore) release(orgID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if c := s.inflight[orgID]; c > 1 {
		s.inflight[orgID] = c - 1
	} else {
		delete(s.inflight, orgID)
	}
}

// InflightLimitByOrg returns a chi-compatible middleware that rejects a
// request with 429 if the org is at the concurrency cap; otherwise it runs
// and releases the slot when the handler returns. Must run AFTER LicenseAuth.
func InflightLimitByOrg(s *OrgInflightSemaphore) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)
			if orgID == "" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"org context required"}`))
				return
			}
			if !s.acquire(orgID) {
				w.Header().Set("Retry-After", "30")
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"error":"too many concurrent requests for this org"}`))
				return
			}
			defer s.release(orgID)
			next.ServeHTTP(w, r)
		})
	}
}

func clientIP(r *http.Request) string {
	// chi's RealIP middleware promotes X-Forwarded-For / X-Real-IP into
	// r.RemoteAddr. Strip the optional port. The old strings.LastIndex(":")
	// trim mangled IPv6 keys (a bare "2001:db8::1" lost its final segment),
	// so use net.SplitHostPort which understands the bracketed "[v6]:port"
	// form; on a bare IP (no port) it errors and we keep the address as-is.
	host := r.RemoteAddr
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")

	ip := net.ParseIP(host)
	if ip == nil {
		return host
	}
	// G3R2-06: collapse IPv6 to its /64 routing prefix so a single client
	// cannot spray the limiter from distinct addresses inside one
	// allocation (a /64 is the smallest block routinely assigned). IPv4
	// addresses are keyed in full.
	if ip.To4() == nil {
		if masked := ip.Mask(net.CIDRMask(64, 128)); masked != nil {
			return masked.String() + "/64"
		}
	}
	return ip.String()
}
