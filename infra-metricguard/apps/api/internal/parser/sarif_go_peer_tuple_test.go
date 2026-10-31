package parser

import (
	"github.com/metricguard/api/internal/model"
	"testing"
)

func TestGoPeerTuplePriorOccurrence(t *testing.T) {
	r := goMigratedResult("MG-GO-229", goCurrentKey, goPriorKey,
		"go_peer_tuple_v1", goOccurrence)
	if err := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{r}}}); err != nil {
		t.Fatal(err)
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
	if err := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{first, second}}}); err == nil {
		t.Fatal("shared predecessor across different verdicts accepted")
	}
	// An unchanged alias claimant participates too.
	second = goMigratedResult("MG-GO-229", goPriorKey, "", "", "other-occurrence")
	second.Properties.MetricGuard.Classification = "needs_review"
	if err := refuseGoPeerAliasCollisions([]sarifRun{{Results: []sarifResult{first, second}}}); err == nil {
		t.Fatal("unchanged predecessor claimant ignored")
	}
}
