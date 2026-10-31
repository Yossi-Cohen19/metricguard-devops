package parser

import (
	"encoding/json"
	"testing"

	"github.com/metricguard/api/internal/model"
)

func TestGoPeerTuplePriorOccurrence(t *testing.T) {
	r := goMigratedResult("MG-GO-229", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", goOccurrence)
	if diagnostics := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{r}}}); len(diagnostics) != 0 {
		t.Fatal(diagnostics)
	}
	b := newBaselineSet("main", BaselineSourceUploadBranch, nil,
		[]model.BaselineOccurrence{{Fingerprint: goPriorKey, OccurrenceKey: goOccurrence}})
	f := toFindings(t, []sarifResult{r}, b)[0]
	if f.Status != "suppressed" || f.Fingerprint != goCurrentKey {
		t.Fatalf("peer predecessor occurrence did not match: %#v", f)
	}
	if next := toFindings(t, []sarifResult{r}, b)[0]; next.Status != "open" {
		t.Fatal("peer predecessor occurrence reused")
	}
	legacy := newBaselineSet("main", BaselineSourceUploadBranch, []string{goPriorKey}, nil)
	if old := toFindings(t, []sarifResult{r}, legacy)[0]; old.Status != "open" {
		t.Fatal("peer alias granted fingerprint-only suppression")
	}
}

func TestGoPeerTupleMixedVerdictAliasRefusesEqualSuccessor(t *testing.T) {
	first := goMigratedResult("MG-GO-229", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", goOccurrence)
	second := first
	copyProps := *first.Properties.MetricGuard
	copyProps.Classification = "needs_review"
	second.Properties.MetricGuard = &copyProps
	if diagnostics := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{first, second}}}); len(diagnostics) == 0 {
		t.Fatal("shared predecessor across different verdicts accepted")
	}
	if first.Properties.MetricGuard.BaselineFingerprintPrevious != "" {
		t.Fatal("mixed predecessor survived refusal")
	}
	// An unchanged alias claimant participates too.
	first = goMigratedResult("MG-GO-229", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", goOccurrence)
	second = goMigratedResult("MG-GO-229", goPriorKey, "", "", "other-occurrence")
	second.Properties.MetricGuard.Classification = "needs_review"
	if diagnostics := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{first, second}}}); len(diagnostics) == 0 {
		t.Fatal("unchanged predecessor claimant ignored")
	}
}

func TestNativeGoPeerOccurrenceTransport(t *testing.T) {
	f := nativeFinding{RuleID: "MG-GO-229", Fingerprint: goCurrentKey,
		OccurrenceKey: goOccurrence, BaselineFingerprintPrevious: goPriorKey,
		BaselineFingerprintsPrevious: []string{goPriorKey},
		FingerprintMigrationKind:     "go_peer_tuple_v1", SignalClassification: "true_danger"}
	raw, err := json.Marshal(nativeReport{Findings: []nativeFinding{f}})
	if err != nil {
		t.Fatal(err)
	}
	report, err := decodeReport(raw)
	if err != nil {
		t.Fatal(err)
	}
	r := report.Runs[0].Results[0]
	if r.PartialFingerprints[sarifOccurrenceKeyName] != goOccurrence ||
		r.Properties.MetricGuard.BaselineFingerprintPrevious != goPriorKey ||
		r.Properties.MetricGuard.FingerprintMigrationKind != "go_peer_tuple_v1" {
		t.Fatalf("native continuity dropped: %#v", r)
	}
}

func TestGoPeerSameVerdictDistinctOccurrencesRetainAliases(t *testing.T) {
	first := goMigratedResult("MG-GO-229", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", goOccurrence)
	second := goMigratedResult("MG-GO-229", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", "other-occurrence")
	if diagnostics := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{first, second}}}); len(diagnostics) != 0 {
		t.Fatal(diagnostics)
	}
	if first.Properties.MetricGuard.BaselineFingerprintPrevious != goPriorKey {
		t.Fatal("single-verdict alias refused")
	}
}

func TestGoPeerGuardIncludesOtherMigrationClaimants(t *testing.T) {
	first := goMigratedResult("MG-GO-SSA-PARAM", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", goOccurrence)
	second := goMigratedResult("MG-GO-SSA-PARAM", "dddddddddddddddd", goPriorKey,
		"go_emission_slot_v1", "other-occurrence")
	second.Properties.MetricGuard.Classification = "needs_review"
	if diagnostics := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{first, second}}}); len(diagnostics) == 0 {
		t.Fatal("unchanged migration alias claimant ignored")
	}
	if first.Properties.MetricGuard.BaselineFingerprintPrevious != "" || second.Properties.MetricGuard.BaselineFingerprintPrevious != "" {
		t.Fatal("mixed alias survived on a migration claimant")
	}
}
