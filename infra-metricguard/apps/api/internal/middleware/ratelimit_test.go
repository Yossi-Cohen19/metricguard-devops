package middleware

import (
	"net/http"
	"testing"
	"time"
)

// TestClientIP_KeyNormalization covers G3R2-06: the rate-limit key must
// be derived correctly for IPv4 and IPv6, and IPv6 must collapse to its
// /64 prefix so distinct addresses inside one allocation share a budget.
// The pre-fix strings.LastIndex(":") trim mangled bare IPv6 keys.
func TestClientIP_KeyNormalization(t *testing.T) {
	cases := []struct {
		name       string
		remoteAddr string
		want       string
	}{
		{"ipv4_with_port", "203.0.113.7:54321", "203.0.113.7"},
		{"ipv4_bare", "203.0.113.7", "203.0.113.7"},
		{"ipv6_bracket_port", "[2001:db8:1:2:3:4:5:6]:443", "2001:db8:1:2::/64"},
		{"ipv6_bare", "2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"},
		{"ipv6_same_prefix_different_suffix", "2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"},
		{"ipv6_loopback", "::1", "::/64"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := &http.Request{RemoteAddr: tc.remoteAddr}
			if got := clientIP(r); got != tc.want {
				t.Fatalf("clientIP(%q) = %q, want %q", tc.remoteAddr, got, tc.want)
			}
		})
	}
}

// TestClientIP_IPv6SuffixSpraySharesBudget proves two addresses in the
// same /64 map to one key (the G3R2-06 spray-resistance goal).
func TestClientIP_IPv6SuffixSpraySharesBudget(t *testing.T) {
	a := clientIP(&http.Request{RemoteAddr: "[2001:db8:1:2::aaaa]:1"})
	b := clientIP(&http.Request{RemoteAddr: "[2001:db8:1:2::bbbb]:2"})
	if a != b {
		t.Fatalf("expected same /64 key, got %q vs %q", a, b)
	}
}

// TestAllow_EnforcesLimit verifies the sliding-window budget and that a
// refused hit does not itself consume budget.
func TestAllow_EnforcesLimit(t *testing.T) {
	l := NewIPRateLimiter(3, time.Minute)
	ip := "203.0.113.7"
	for i := 0; i < 3; i++ {
		if !l.Allow(ip) {
			t.Fatalf("hit %d should be allowed", i+1)
		}
	}
	if l.Allow(ip) {
		t.Fatal("4th hit should be refused")
	}
	// Per-IP slice is bounded by limit (refused hits are not recorded).
	if got := len(l.hits[ip]); got != 3 {
		t.Fatalf("per-IP slice len = %d, want 3 (refused hits not recorded)", got)
	}
}

// TestAllow_SweepIntervalDerivedFromWindow covers G3R2-06: the sweep
// cadence tracks the window (min 1 min) rather than a fixed 10 min, so
// the map does not accumulate spoofed IPs between sweeps.
func TestAllow_SweepIntervalDerivedFromWindow(t *testing.T) {
	if l := NewIPRateLimiter(10, 5*time.Minute); l.sweepInterval != 5*time.Minute {
		t.Fatalf("sweepInterval = %v, want 5m (window)", l.sweepInterval)
	}
	if l := NewIPRateLimiter(10, time.Second); l.sweepInterval != time.Minute {
		t.Fatalf("sweepInterval = %v, want 1m floor", l.sweepInterval)
	}
}
