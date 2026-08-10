package handler

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/metricguard/api/internal/model"
)

func recentReportsRequest(h *FindingsHandler, org string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/recent-reports", nil)
	if org != "" {
		req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	}
	rec := httptest.NewRecorder()
	h.RecentReports(rec, req)
	return rec
}

func TestRecentReportsTenantIsolationAndSafeSummary(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	orgA := "org_recent_a_" + uuid.NewString()[:8]
	orgB := "org_recent_b_" + uuid.NewString()[:8]
	for _, org := range []string{orgA, orgB} {
		if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
			t.Fatalf("seed org: %v", err)
		}
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE org_id IN ($1, $2)`, orgA, orgB)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id IN ($1, $2)`, orgA, orgB)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id IN ($1, $2)`, orgA, orgB)
	})

	findingsReport := uuid.NewString()
	cleanReport := uuid.NewString()
	foreignReport := uuid.NewString()
	memoryHealthReport := `{
      "runs": [{
        "properties": {
          "metricguard": {
            "scan_health": {
              "coverage_degraded": true,
              "memory_limited_modules": [{
                "module": "external-secrets",
                "packages_completed": 127,
                "packages_total": 128,
                "memory_limit_mb": 4096,
                "memory_peak_rss_mb": 3990,
                "memory_partition_batches": 4,
                "message": "SSA coverage partial on module external-secrets: 127 of 128 packages, reason: memory limit"
              }]
            }
          }
        }
      }]
    }`
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports
		 (id, org_id, repository, commit_sha, branch, tool_name, raw_report, parse_state, created_at)
		 VALUES
		 ($1, $2, $3, $4, $5, 'metricguard', $11::jsonb, 'findings', $6),
		 ($7, $2, 'redacted', '', '', 'metricguard', '{}'::jsonb, 'clean', $8),
		 ($9, $10, 'other/secret', '', '', 'metricguard', '{}'::jsonb, 'needs_attention', $6)`,
		findingsReport, orgA, "https://private-token@github.com/acme/widgets.git?token=hidden",
		"abcdef1234567890", "feature/receipts", time.Now().UTC(),
		cleanReport, time.Now().Add(-time.Hour).UTC(), foreignReport, orgB,
		memoryHealthReport,
	); err != nil {
		t.Fatalf("seed reports: %v", err)
	}
	for i := 0; i < 2; i++ {
		if _, err := pool.Exec(ctx,
			`INSERT INTO findings (report_id, org_id, rule_id, severity, repository)
			 VALUES ($1, $2, $3, 'high', 'acme/widgets')`,
			findingsReport, orgA, "MG-TEST-"+string(rune('A'+i)),
		); err != nil {
			t.Fatalf("seed finding: %v", err)
		}
	}

	h := NewFindingsHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	rec := recentReportsRequest(h, orgA)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var response model.RecentReportsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(response.Reports) != 2 {
		t.Fatalf("reports=%d, want 2 tenant-owned reports: %s", len(response.Reports), rec.Body.String())
	}
	latest := response.Reports[0]
	if latest.ID != findingsReport || latest.Repository != "acme/widgets" || latest.FindingCount != 2 || latest.ParseState != model.ReportParseStateFindings {
		t.Fatalf("unexpected findings receipt: %+v", latest)
	}
	if latest.CommitSHA != "abcdef1234567890" || latest.Branch != "feature/receipts" {
		t.Fatalf("revision metadata mismatch: %+v", latest)
	}
	if latest.ScanHealth == nil || !latest.ScanHealth.CoverageDegraded ||
		len(latest.ScanHealth.MemoryLimitedModules) != 1 {
		t.Fatalf("memory-limit scan health missing: %+v", latest.ScanHealth)
	}
	if got := latest.ScanHealth.MemoryLimitedModules[0].Message; got !=
		"SSA coverage partial on module external-secrets: 127 of 128 packages, reason: memory limit" {
		t.Fatalf("memory-limit message=%q", got)
	}
	if response.Reports[1].ID != cleanReport || response.Reports[1].FindingCount != 0 || response.Reports[1].ParseState != model.ReportParseStateClean {
		t.Fatalf("unexpected clean receipt: %+v", response.Reports[1])
	}
	if response.Reports[1].Repository != "" {
		t.Fatalf("redacted repository leaked: %q", response.Reports[1].Repository)
	}
	if response.Reports[1].ScanHealth != nil {
		t.Fatalf("healthy report gained scan-health noise: %+v", response.Reports[1].ScanHealth)
	}
	body := rec.Body.String()
	if body == "" || containsAny(body, "private-token", "token=hidden", orgA, orgB, "other/secret") {
		t.Fatalf("unsafe metadata or tenant identifier leaked: %s", body)
	}
}

func TestRecentReportsRequiresOrganizationContext(t *testing.T) {
	h := NewFindingsHandler(nil, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	rec := recentReportsRequest(h, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status=%d, want 401", rec.Code)
	}
	if !containsAny(rec.Body.String(), "authorization_required") {
		t.Fatalf("missing safe authorization response: %s", rec.Body.String())
	}
}

func containsAny(value string, candidates ...string) bool {
	for _, candidate := range candidates {
		if candidate != "" && strings.Contains(value, candidate) {
			return true
		}
	}
	return false
}
