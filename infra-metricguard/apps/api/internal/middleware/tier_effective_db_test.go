package middleware

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/handler"
)

// seedEnterpriseBilling seeds an active enterprise license with explicit
// billing-lifecycle fields and registers cleanup. pastDueSince / graceUntil are
// optional (pass nil to leave NULL).
func seedEnterpriseBilling(t *testing.T, pool *pgxpool.Pool, org, paymentStatus string, pastDueSince, graceUntil *time.Time) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	if _, err := pool.Exec(ctx,
		`INSERT INTO licenses (key_hash, org_id, tier, expires_at, active, payment_status, past_due_since, grace_until)
		 VALUES (digest($1,'sha256'), $2, 'enterprise', now()+interval '30 days', true, $3, $4, $5)`,
		"k_"+org, org, paymentStatus, pastDueSince, graceUntil,
	); err != nil {
		t.Fatalf("seed enterprise license %s: %v", org, err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM licenses WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

// tierInjectedByProGuard runs ProGuard against the seeded org and returns the
// tier string it injects into context (the value RequirePro/RequireCreditOrPro
// then gate on).
func tierInjectedByProGuard(t *testing.T, pool *pgxpool.Pool, org string) (string, int) {
	t.Helper()
	var injected string
	var code int
	sink := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		injected, _ = r.Context().Value(handler.TierKey()).(string)
		w.WriteHeader(http.StatusOK)
	})
	mw := ProGuard(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
	h := mw(sink)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/anything", nil)
	ctx := context.WithValue(req.Context(), handler.OrgIDKey(), org)
	req = req.WithContext(ctx)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	code = rec.Code
	return injected, code
}

// Item 7 / BILLING-002: ProGuard collapses stored tier + billing lifecycle into
// the effective tier, so a past-due/expired-grace Enterprise org is gated as
// credits while an in-window one keeps Enterprise.
func TestProGuard_EffectiveTierDowngrade(t *testing.T) {
	pool := reservationTestPool(t)
	defer pool.Close()

	ago := func(d time.Duration) *time.Time { tt := time.Now().Add(-d); return &tt }
	ahead := func(d time.Duration) *time.Time { tt := time.Now().Add(d); return &tt }

	cases := []struct {
		name          string
		paymentStatus string
		pastDueSince  *time.Time
		graceUntil    *time.Time
		wantTier      string
	}{
		{"active enterprise", "active", nil, nil, "enterprise"},
		{"past_due within dunning", "past_due", ago(2 * 24 * time.Hour), nil, "enterprise"},
		{"past_due beyond dunning", "past_due", ago(10 * 24 * time.Hour), nil, "credits"},
		{"canceled in grace", "canceled", nil, ahead(2 * 24 * time.Hour), "enterprise"},
		{"canceled past grace", "canceled", nil, ago(1 * time.Hour), "credits"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			org := "org_eff_" + sanitize(tc.name)
			seedEnterpriseBilling(t, pool, org, tc.paymentStatus, tc.pastDueSince, tc.graceUntil)
			got, code := tierInjectedByProGuard(t, pool, org)
			if code != http.StatusOK {
				t.Fatalf("ProGuard returned %d, want 200", code)
			}
			if got != tc.wantTier {
				t.Fatalf("effective tier = %q, want %q", got, tc.wantTier)
			}
		})
	}
}

func sanitize(s string) string {
	out := make([]rune, 0, len(s))
	for _, r := range s {
		if r == ' ' {
			out = append(out, '_')
			continue
		}
		out = append(out, r)
	}
	return string(out)
}
