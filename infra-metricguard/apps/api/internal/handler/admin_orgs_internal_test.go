package handler

import (
	"bytes"
	"strings"
	"testing"

	"github.com/metricguard/api/internal/license"
)

// P5-ADMIN-004 (Batch B-2): the founder org search/list endpoint builds its
// WHERE filter from q/tier/filter. buildAdminOrgsFilter is the pure,
// injection-safe fragment builder: the free-text q is parameterized ($N) and
// matched against org_id / org_name / license-key hash; tier/filter are fixed
// allowlist literals (never interpolated user input).
func TestBuildAdminOrgsFilter(t *testing.T) {
	t.Run("empty -> no filter", func(t *testing.T) {
		where, args := buildAdminOrgsFilter("", "", "")
		if where != "" || len(args) != 0 {
			t.Fatalf("got (%q, %v), want empty", where, args)
		}
	})

	t.Run("q matches id, name substring, and key hash with sequential placeholders", func(t *testing.T) {
		where, args := buildAdminOrgsFilter("acme", "", "")
		if !strings.Contains(where, "org_id = $1") ||
			!strings.Contains(where, "org_name ILIKE $2") ||
			!strings.Contains(where, "key_hash = $3") {
			t.Fatalf("where missing one of the q clauses: %q", where)
		}
		if !strings.Contains(where, " OR ") {
			t.Fatalf("q clauses must be OR-combined: %q", where)
		}
		if len(args) != 3 {
			t.Fatalf("args = %d, want 3", len(args))
		}
		if args[0] != "acme" {
			t.Fatalf("args[0] = %v, want acme", args[0])
		}
		if args[1] != "%acme%" {
			t.Fatalf("args[1] = %v, want %%acme%%", args[1])
		}
		gotHash, ok := args[2].([]byte)
		if !ok || !bytes.Equal(gotHash, license.HashKey("acme")) {
			t.Fatalf("args[2] must be license.HashKey(q)")
		}
	})

	t.Run("tier enterprise", func(t *testing.T) {
		where, args := buildAdminOrgsFilter("", "enterprise", "")
		if !strings.Contains(where, "tier = 'enterprise'") || len(args) != 0 {
			t.Fatalf("got (%q, %v)", where, args)
		}
	})

	t.Run("tier credits includes basic", func(t *testing.T) {
		where, _ := buildAdminOrgsFilter("", "credits", "")
		if !strings.Contains(where, "tier IN ('credits', 'basic')") {
			t.Fatalf("where = %q", where)
		}
	})

	t.Run("filter past_due", func(t *testing.T) {
		where, _ := buildAdminOrgsFilter("", "", "past_due")
		if !strings.Contains(where, "payment_status = 'past_due'") {
			t.Fatalf("where = %q", where)
		}
	})

	t.Run("filter active", func(t *testing.T) {
		where, _ := buildAdminOrgsFilter("", "", "active")
		if !strings.Contains(where, "active = true") {
			t.Fatalf("where = %q", where)
		}
	})

	t.Run("filter inactive", func(t *testing.T) {
		where, _ := buildAdminOrgsFilter("", "", "inactive")
		if !strings.Contains(where, "active = false") {
			t.Fatalf("where = %q", where)
		}
	})

	t.Run("unknown tier/filter are ignored (no clause)", func(t *testing.T) {
		where, args := buildAdminOrgsFilter("", "bogus", "bogus")
		if where != "" || len(args) != 0 {
			t.Fatalf("unknown tier/filter must be ignored; got (%q, %v)", where, args)
		}
	})

	t.Run("combo keeps q placeholders and ANDs the literals", func(t *testing.T) {
		where, args := buildAdminOrgsFilter("acme", "enterprise", "past_due")
		if len(args) != 3 {
			t.Fatalf("args = %d, want 3 (only q is parameterized)", len(args))
		}
		if !strings.HasPrefix(where, " AND ") {
			t.Fatalf("where must be a leading-AND suffix: %q", where)
		}
		if !strings.Contains(where, "tier = 'enterprise'") || !strings.Contains(where, "payment_status = 'past_due'") {
			t.Fatalf("where missing tier/filter literal: %q", where)
		}
	})
}
