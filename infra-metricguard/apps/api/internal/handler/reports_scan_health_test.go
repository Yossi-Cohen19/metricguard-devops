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

const validTypedMemoryScanHealth = `{
  "schema_version": "metricguard.diagnostic_health.v1",
  "coverage_degraded": true,
  "memory_limited_modules": [{
    "engine": "go-ssa",
    "exc_type": "memory_limit",
    "coverage_degraded": true,
    "packages_completed": 127,
    "packages_total": 128,
    "packages_skipped_memory": 1,
    "memory_limit_mb": 4096,
    "memory_peak_rss_mb": 3990,
    "memory_partition_batches": 4
  }]
}`

func TestRecentReportScanHealthAcceptsTypedReceiptWithoutSourceProse(t *testing.T) {
	health := recentReportScanHealth([]byte(validTypedMemoryScanHealth))
	if health == nil || !health.CoverageDegraded || health.SchemaVersion != diagnosticHealthSchemaV1 ||
		len(health.MemoryLimitedModules) != 1 {
		t.Fatalf("typed memory-limit receipt was not projected: %+v", health)
	}
	component := health.MemoryLimitedModules[0]
	if component.Module != "" || component.Engine != "go-ssa" || component.ErrorClass != "memory_limit" ||
		component.CoverageDegraded == nil || !*component.CoverageDegraded ||
		component.PackagesCompleted != 127 || component.PackagesTotal != 128 ||
		component.PackagesSkippedMemory == nil || *component.PackagesSkippedMemory != 1 ||
		component.MemoryLimitMB == nil || *component.MemoryLimitMB != 4096 ||
		component.MemoryPeakRSSMB == nil || *component.MemoryPeakRSSMB != 3990 ||
		component.MemoryPartitionBatches == nil || *component.MemoryPartitionBatches != 4 {
		t.Fatalf("typed diagnostic facts were lost: %+v", component)
	}
	const want = "SSA coverage partial: 127 of 128 packages, reason: memory limit"
	if component.Message != want {
		t.Fatalf("message=%q, want %q", component.Message, want)
	}
	encoded, err := json.Marshal(health)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), `"module"`) {
		t.Fatalf("typed receipt gained source identity: %s", encoded)
	}
}

func TestRecentReportTypedScanHealthIgnoresSourceStrings(t *testing.T) {
	var raw map[string]any
	if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
		t.Fatal(err)
	}
	component := raw["memory_limited_modules"].([]any)[0].(map[string]any)
	component["module"] = "private-module-name"
	component["message"] = "private-parser-text"
	component["unknown"] = "private-diagnostic-field"
	encoded, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	health := recentReportScanHealth(encoded)
	if health == nil {
		t.Fatal("typed receipt incorrectly requires source strings")
	}
	projected, err := json.Marshal(health)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(projected), "private-") {
		t.Fatalf("source strings survived typed projection: %s", projected)
	}
}

func TestRecentReportTypedScanHealthIgnoresLegacyProseOfAnyType(t *testing.T) {
	for _, value := range []any{nil, 42, true, []any{"private-prose"}, map[string]any{"private": "prose"}} {
		var raw map[string]any
		if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
			t.Fatal(err)
		}
		component := raw["memory_limited_modules"].([]any)[0].(map[string]any)
		component["module"], component["message"] = value, value
		encoded, err := json.Marshal(raw)
		if err != nil {
			t.Fatal(err)
		}
		health := recentReportScanHealth(encoded)
		if health == nil || len(health.MemoryLimitedModules) != 1 ||
			health.MemoryLimitedModules[0].PackagesCompleted != 127 {
			t.Fatalf("unused legacy prose affected typed receipt: value=%v, health=%+v", value, health)
		}
		projected, err := json.Marshal(health)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(projected), "private") || strings.Contains(string(projected), `"module"`) {
			t.Fatalf("unused legacy prose was projected: %s", projected)
		}
	}
}

func TestRecentReportTypedScanHealthMalformedRowKeepsValidRows(t *testing.T) {
	for _, malformed := range []any{nil, 42, "private-prose", []any{1},
		map[string]any{"engine": map[string]any{"private": "prose"}},
		map[string]any{"engine": "go-ssa", "packages_total": "invalid-count"}} {
		var raw map[string]any
		if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
			t.Fatal(err)
		}
		valid := raw["memory_limited_modules"].([]any)[0]
		raw["memory_limited_modules"] = []any{malformed, valid, malformed}
		encoded, err := json.Marshal(raw)
		if err != nil {
			t.Fatal(err)
		}
		health := recentReportScanHealth(encoded)
		if health == nil || len(health.MemoryLimitedModules) != 1 ||
			health.MemoryLimitedModules[0].PackagesCompleted != 127 {
			t.Fatalf("malformed row erased valid receipt: malformed=%v, health=%+v", malformed, health)
		}
	}
}

func TestRecentReportTypedScanHealthRejectsMalformedFacts(t *testing.T) {
	tests := map[string]func(map[string]any, map[string]any){
		"unknown version":         func(raw, _ map[string]any) { raw["schema_version"] = "metricguard.diagnostic_health.v2" },
		"empty version":           func(raw, _ map[string]any) { raw["schema_version"] = "" },
		"null version":            func(raw, _ map[string]any) { raw["schema_version"] = nil },
		"numeric version":         func(raw, _ map[string]any) { raw["schema_version"] = 1 },
		"no version":              func(raw, _ map[string]any) { delete(raw, "schema_version") },
		"healthy outer":           func(raw, _ map[string]any) { raw["coverage_degraded"] = false },
		"wrong engine":            func(_, row map[string]any) { row["engine"] = "private-engine" },
		"wrong class":             func(_, row map[string]any) { row["exc_type"] = "exception" },
		"missing class":           func(_, row map[string]any) { delete(row, "exc_type") },
		"healthy row":             func(_, row map[string]any) { row["coverage_degraded"] = false },
		"missing row degradation": func(_, row map[string]any) { delete(row, "coverage_degraded") },
		"missing completed":       func(_, row map[string]any) { delete(row, "packages_completed") },
		"missing total":           func(_, row map[string]any) { delete(row, "packages_total") },
		"negative completed":      func(_, row map[string]any) { row["packages_completed"] = -1 },
		"completed exceeds total": func(_, row map[string]any) { row["packages_completed"] = 129 },
		"zero total":              func(_, row map[string]any) { row["packages_total"] = 0 },
		"fractional count":        func(_, row map[string]any) { row["packages_total"] = 128.5 },
		"negative skipped":        func(_, row map[string]any) { row["packages_skipped_memory"] = -1 },
		"excess skipped":          func(_, row map[string]any) { row["packages_skipped_memory"] = 129 },
		"complete coverage": func(_, row map[string]any) {
			row["packages_completed"] = 128
			row["packages_skipped_memory"] = 0
		},
		"small memory limit": func(_, row map[string]any) { row["memory_limit_mb"] = 31 },
		"negative rss":       func(_, row map[string]any) { row["memory_peak_rss_mb"] = -1 },
		"zero partitions":    func(_, row map[string]any) { row["memory_partition_batches"] = 0 },
	}
	for name, mutate := range tests {
		t.Run(name, func(t *testing.T) {
			var raw map[string]any
			if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
				t.Fatal(err)
			}
			component := raw["memory_limited_modules"].([]any)[0].(map[string]any)
			mutate(raw, component)
			encoded, err := json.Marshal(raw)
			if err != nil {
				t.Fatal(err)
			}
			if health := recentReportScanHealth(encoded); health != nil {
				t.Fatalf("malformed typed receipt was projected: %+v", health)
			}
		})
	}
}

func TestRecentReportTypedScanHealthPreservesEqualReceiptsAndBoundsRows(t *testing.T) {
	var raw map[string]any
	if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
		t.Fatal(err)
	}
	component := raw["memory_limited_modules"].([]any)[0]
	for _, count := range []int{2, recentReportMemoryModuleLimit + 1} {
		rows := make([]any, count)
		for i := range rows {
			rows[i] = component
		}
		raw["memory_limited_modules"] = rows
		encoded, err := json.Marshal(raw)
		if err != nil {
			t.Fatal(err)
		}
		health := recentReportScanHealth(encoded)
		want := min(count, recentReportMemoryModuleLimit)
		if health == nil || len(health.MemoryLimitedModules) != want {
			t.Fatalf("count=%d projection=%+v, want %d rows", count, health, want)
		}
	}
}

func TestRecentReportTypedScanHealthAllowsMissingOptionalSkipCount(t *testing.T) {
	raw := strings.Replace(validTypedMemoryScanHealth, `"packages_skipped_memory": 1,`, "", 1)
	health := recentReportScanHealth([]byte(raw))
	if health == nil || health.MemoryLimitedModules[0].PackagesSkippedMemory != nil {
		t.Fatalf("optional skip count changed the receipt: %+v", health)
	}
}

func TestRecentReportTypedScanHealthAcceptsMinimalClassAndCounts(t *testing.T) {
	const raw = `{
      "schema_version": "metricguard.diagnostic_health.v1",
      "coverage_degraded": true,
      "memory_limited_modules": [{
        "engine": "go-ssa", "exc_type": "memory_limit", "coverage_degraded": true,
        "packages_completed": 127, "packages_total": 128
      }]
    }`
	health := recentReportScanHealth([]byte(raw))
	if health == nil || len(health.MemoryLimitedModules) != 1 {
		t.Fatalf("minimal typed coverage facts were discarded: %+v", health)
	}
	component := health.MemoryLimitedModules[0]
	if component.PackagesCompleted != 127 || component.PackagesTotal != 128 ||
		component.MemoryLimitMB != nil || component.MemoryPeakRSSMB != nil || component.MemoryPartitionBatches != nil {
		t.Fatalf("minimal typed facts changed or optional facts invented: %+v", component)
	}
}

func TestRecentReportTypedScanHealthValidatesOptionalMemoryFactsWhenPresent(t *testing.T) {
	for _, field := range []string{"memory_limit_mb", "memory_peak_rss_mb", "memory_partition_batches"} {
		for _, invalid := range []any{nil, true, "invalid", 1.5, []any{32}, map[string]any{"count": 32}} {
			var raw map[string]any
			if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
				t.Fatal(err)
			}
			component := raw["memory_limited_modules"].([]any)[0].(map[string]any)
			component[field] = invalid
			encoded, err := json.Marshal(raw)
			if err != nil {
				t.Fatal(err)
			}
			if health := recentReportScanHealth(encoded); health != nil {
				t.Fatalf("invalid optional fact accepted: %s=%v, health=%+v", field, invalid, health)
			}
		}
		var raw map[string]any
		if err := json.Unmarshal([]byte(validTypedMemoryScanHealth), &raw); err != nil {
			t.Fatal(err)
		}
		component := raw["memory_limited_modules"].([]any)[0].(map[string]any)
		delete(component, field)
		encoded, err := json.Marshal(raw)
		if err != nil {
			t.Fatal(err)
		}
		if health := recentReportScanHealth(encoded); health == nil {
			t.Fatalf("missing optional fact discarded known partial coverage: %s", field)
		}
	}
}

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
