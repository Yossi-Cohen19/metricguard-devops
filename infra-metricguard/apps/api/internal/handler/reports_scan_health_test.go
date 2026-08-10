package handler

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/metricguard/api/internal/model"
)

const validMemoryScanHealth = `{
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
}`

func TestRecentReportScanHealthProjectsMemoryLimitReceipt(t *testing.T) {
	health := recentReportScanHealth([]byte(validMemoryScanHealth))
	if health == nil || !health.CoverageDegraded {
		t.Fatalf("memory-limit receipt was not projected: %+v", health)
	}
	if len(health.MemoryLimitedModules) != 1 {
		t.Fatalf("memory-limited modules=%d, want 1", len(health.MemoryLimitedModules))
	}
	module := health.MemoryLimitedModules[0]
	if module.Module != "external-secrets" || module.PackagesCompleted != 127 ||
		module.PackagesTotal != 128 {
		t.Fatalf("unexpected memory-limit projection: %+v", module)
	}
	const want = "SSA coverage partial on module external-secrets: 127 of 128 packages, reason: memory limit"
	if module.Message != want {
		t.Fatalf("message=%q, want %q", module.Message, want)
	}
}

func TestRecentReportScanHealthOmitsHealthyAndMalformedReceipts(t *testing.T) {
	tests := map[string]string{
		"absent":          "null",
		"healthy":         `{"coverage_degraded": false, "memory_limited_modules": []}`,
		"missing modules": `{"coverage_degraded": true}`,
		"wrong message": `{
          "coverage_degraded": true,
          "memory_limited_modules": [{
            "module": "external-secrets",
            "packages_completed": 127,
            "packages_total": 128,
            "memory_limit_mb": 4096,
            "memory_peak_rss_mb": 3990,
            "memory_partition_batches": 4,
            "message": "everything is fine"
          }]
        }`,
		"impossible counts": `{
          "coverage_degraded": true,
          "memory_limited_modules": [{
            "module": "external-secrets",
            "packages_completed": 129,
            "packages_total": 128,
            "memory_limit_mb": 4096,
            "memory_peak_rss_mb": 3990,
            "memory_partition_batches": 4,
            "message": "SSA coverage partial on module external-secrets: 129 of 128 packages, reason: memory limit"
          }]
        }`,
		"missing partition count": `{
          "coverage_degraded": true,
          "memory_limited_modules": [{
            "module": "external-secrets",
            "packages_completed": 126,
            "packages_total": 128,
            "memory_limit_mb": 4096,
            "memory_peak_rss_mb": 3990,
            "message": "SSA coverage partial on module external-secrets: 126 of 128 packages, reason: memory limit"
          }]
        }`,
	}
	for name, raw := range tests {
		t.Run(name, func(t *testing.T) {
			if health := recentReportScanHealth([]byte(raw)); health != nil {
				t.Fatalf("malformed/healthy receipt was projected: %+v", health)
			}
		})
	}
}

func TestRecentReportScanHealthDeduplicatesExactModules(t *testing.T) {
	raw := `{
      "coverage_degraded": true,
      "memory_limited_modules": [
        {
          "module": "customer",
          "packages_completed": 1,
          "packages_total": 2,
          "memory_limit_mb": 64,
          "memory_peak_rss_mb": 63,
          "memory_partition_batches": 2,
          "message": "SSA coverage partial on module customer: 1 of 2 packages, reason: memory limit"
        },
        {
          "module": "customer",
          "packages_completed": 1,
          "packages_total": 2,
          "memory_limit_mb": 64,
          "memory_peak_rss_mb": 63,
          "memory_partition_batches": 2,
          "message": "SSA coverage partial on module customer: 1 of 2 packages, reason: memory limit"
        }
      ]
    }`
	health := recentReportScanHealth([]byte(raw))
	if health == nil || len(health.MemoryLimitedModules) != 1 {
		t.Fatalf("exact duplicate was not collapsed: %+v", health)
	}
}

func TestRecentReportSummaryOmitsHealthyScanHealth(t *testing.T) {
	encoded, err := json.Marshal(model.RecentReportSummary{
		ID:         "healthy-report",
		ReceivedAt: time.Unix(0, 0).UTC(),
		ParseState: model.ReportParseStateClean,
	})
	if err != nil {
		t.Fatalf("marshal healthy recent report: %v", err)
	}
	if strings.Contains(string(encoded), "scan_health") {
		t.Fatalf("healthy summary gained scan-health noise: %s", encoded)
	}
}
