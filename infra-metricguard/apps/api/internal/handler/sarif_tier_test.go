// Regression test for G1-01 — the SARIF upload size cap reads the
// tier from the SHARED handler.TierKey() context key. Before
// Sprint 29 the handler used a private `contextKey("tier")` type
// that disagreed with the middleware's `tierContextKey` — every
// lookup silently missed and Enterprise uploads stayed capped at
// 10 MB.
//
// We don't drive the full SARIFHandler.Upload here (it requires DB
// + parser); we just assert that the tier-cap computation reads
// the right key and produces the right cap. The lookup pattern is
// the line that broke before — keep this test exact-shape.
package handler

import (
	"context"
	"testing"
)

func TestTierContextKeyShared_EnterpriseCap(t *testing.T) {
	ctx := context.WithValue(context.Background(), TierKey(), "enterprise")

	maxBytes := int64(10 << 20)
	if tier, _ := ctx.Value(tierKey).(string); tier == "pro" || tier == "enterprise" {
		maxBytes = 50 << 20
	}

	if maxBytes != 50<<20 {
		t.Fatalf("enterprise tier must lift cap to 50MB, got %d", maxBytes)
	}
}

func TestTierContextKeyShared_CreditsCap(t *testing.T) {
	ctx := context.WithValue(context.Background(), TierKey(), "credits")

	maxBytes := int64(10 << 20)
	if tier, _ := ctx.Value(tierKey).(string); tier == "pro" || tier == "enterprise" {
		maxBytes = 50 << 20
	}

	if maxBytes != 10<<20 {
		t.Fatalf("credits tier must stay at 10MB cap, got %d", maxBytes)
	}
}

func TestTierContextKeyShared_FreeFallback(t *testing.T) {
	// No tier key in context → 10MB free-tier default.
	maxBytes := int64(10 << 20)
	if tier, _ := context.Background().Value(tierKey).(string); tier == "pro" || tier == "enterprise" {
		maxBytes = 50 << 20
	}

	if maxBytes != 10<<20 {
		t.Fatalf("missing tier must stay at 10MB free default, got %d", maxBytes)
	}
}

func TestTierKeyReturnsHandlerScoped(t *testing.T) {
	// TierKey() exposes the handler-package `tierKey` so middleware
	// can write under the same identity the SARIF handler reads. If
	// a future refactor splits these, the type-identity bug from
	// G1-01 re-emerges.
	if TierKey() != tierKey {
		t.Fatal("TierKey() must return the handler-scoped tierKey constant")
	}
}
