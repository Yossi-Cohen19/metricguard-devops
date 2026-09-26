package parser

import (
	"testing"

	"github.com/metricguard/api/internal/model"
)

const (
	goCurrentKey = "0acd2c26b7aee7ed"
	goPriorKey   = "352f6b6a6c9762ab"
	goOccurrence = "content-occurrence-1"
)

func goMigratedResult(rule, current, prior, kind, occurrence string) sarifResult {
	r := mgResult("error", metricGuardProps{
		Fingerprint:                 current,
		BaselineFingerprintPrevious: prior,
		FingerprintMigrationKind:    kind,
		Classification:              "true_danger", Status: "open",
	})
	r.RuleID = rule
	r.PartialFingerprints = map[string]string{sarifOccurrenceKeyName: occurrence}
	return r
}

func TestR7GoEmissionSlotPriorOccurrenceBaseline(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil,
		[]model.BaselineOccurrence{{Fingerprint: goPriorKey, OccurrenceKey: goOccurrence}})
	r := goMigratedResult("MG-GO-SSA-PARAM", goCurrentKey, goPriorKey,
		"go_emission_slot_v1", goOccurrence)
	f := toFindings(t, []sarifResult{r}, baseline)[0]
	if f.Fingerprint != goCurrentKey || f.Status != "suppressed" ||
		f.BaselineMatch != BaselineMatchingOccurrence {
		t.Fatalf("prior occurrence did not rebind while keeping current key: %#v", f)
	}
	// The prior pair is occurrence-scoped and consumed exactly once.
	f2 := toFindings(t, []sarifResult{r}, baseline)[0]
	if f2.Status != "open" {
		t.Fatalf("prior occurrence reused: %#v", f2)
	}
}

func TestR7GoEmissionSlotPriorLegacyBaseline(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch,
		[]string{goPriorKey}, nil)
	r := goMigratedResult("MG-GO-SSA-PARAM", goCurrentKey, goPriorKey,
		"go_emission_slot_v1", goOccurrence)
	f := toFindings(t, []sarifResult{r}, baseline)[0]
	if f.Fingerprint != goCurrentKey || f.Status != "suppressed" ||
		f.BaselineMatch != BaselineMatchingLegacyFingerprint {
		t.Fatalf("legacy prior did not rebind: %#v", f)
	}
}

func TestR7GoEmissionSlotSecondPriorOccurrenceBaseline(t *testing.T) {
	retiredRecipeKey := "aaaaaaaaaaaaaaaa"
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil,
		[]model.BaselineOccurrence{{Fingerprint: retiredRecipeKey, OccurrenceKey: goOccurrence}})
	r := goMigratedResult("MG-GO-SSA-PARAM", goCurrentKey, goPriorKey,
		"go_emission_slot_v1", goOccurrence)
	r.Properties.MetricGuard.BaselineFingerprintsPrevious = []string{
		goPriorKey, retiredRecipeKey,
	}
	f := toFindings(t, []sarifResult{r}, baseline)[0]
	if f.Status != "suppressed" || f.Fingerprint != goCurrentKey ||
		f.BaselineMatch != BaselineMatchingOccurrence {
		t.Fatalf("second exact predecessor did not rebind: %#v", f)
	}
	r.Properties.MetricGuard.BaselineFingerprintsPrevious = []string{
		retiredRecipeKey, goPriorKey,
	}
	bad := toFindings(t, []sarifResult{r}, newBaselineSet("main",
		BaselineSourceUploadBranch, nil,
		[]model.BaselineOccurrence{{Fingerprint: retiredRecipeKey, OccurrenceKey: goOccurrence}}))[0]
	if bad.Status != "open" {
		t.Fatalf("conflicting singular/plural migration aliases accepted: %#v", bad)
	}
}

func TestR7GoEmissionSlotPriorRefusesMalformedOrUnscopedAliases(t *testing.T) {
	for _, tc := range []struct{ name, rule, prior, kind, occurrence string }{
		{"wrong_rule", "MG-JAVA-SSA-PARAM", goPriorKey, "go_emission_slot_v1", goOccurrence},
		{"wrong_kind", "MG-GO-SSA-PARAM", goPriorKey, "generic_migration", goOccurrence},
		{"bad_key", "MG-GO-SSA-PARAM", "attacker-key", "go_emission_slot_v1", goOccurrence},
		{"wrong_occurrence", "MG-GO-SSA-PARAM", goPriorKey, "go_emission_slot_v1", "other-occurrence"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil,
				[]model.BaselineOccurrence{{Fingerprint: goPriorKey, OccurrenceKey: goOccurrence}})
			r := goMigratedResult(tc.rule, goCurrentKey, tc.prior, tc.kind, tc.occurrence)
			f := toFindings(t, []sarifResult{r}, baseline)[0]
			if f.Status != "open" || f.Fingerprint != goCurrentKey || f.BaselineMatch != "" {
				t.Fatalf("untrusted prior alias matched baseline: %#v", f)
			}
		})
	}
}
