package parser

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/metricguard/api/internal/model"
)

func newTestParser() *SARIFParser {
	return NewSARIFParser(nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func mgResult(level string, mg metricGuardProps) sarifResult {
	return sarifResult{
		RuleID:     "MG-GO-SSA-PARAM",
		Level:      level,
		Message:    sarifMessage{Text: "dynamic label"},
		Properties: sarifProperties{MetricGuard: &mg},
	}
}

func TestDecodeReportAcceptsNativeMetricGuardJSON(t *testing.T) {
	raw := []byte(`{
	  "engine_name": "metricguard",
	  "engine_version": "9.9.9",
	  "engine_commit": "abc123",
	  "findings": [{
	    "rule_id": "MG-GO-SSA-PARAM",
	    "severity": "high",
	    "message": "dynamic label",
	    "file_path": "pkg/http/handler.go",
	    "line_number": 42,
	    "offending_code_snippet": "counter.WithLabelValues(userID).Inc()",
	    "confidence_score": 92,
	    "engine_confidence": "HIGH",
	    "economic_impact": {
	      "estimated_monthly_cost_usd": 123.45,
	      "estimated_series_increase": 456,
	      "assumed_cardinality": 789,
	      "cardinality_archetype": "url_path",
	      "assumption_source": "archetype_default",
	      "cardinality_source": "static",
	      "platform": "prometheus",
	      "unit_price_usd": 0.0065,
	      "pricing_source": "static",
	      "pricing_model": "per_series",
	      "risk_description": "Modeled at 789 paths"
	    },
	    "classification": "NOISE",
	    "false_positive_reason": "Go DFA: bounded enum",
	    "fingerprint": "fp-native",
	    "owner": "@platform",
	    "label_or_tag_name": "route",
	    "observed_cardinality": 17,
	    "observed_window": "7d",
	    "observed_provider": "datadog",
	    "lcfl_status": "OBSERVED_BOUNDED"
	  }]
	}`)

	report, err := decodeReport(raw)
	if err != nil {
		t.Fatalf("decodeReport: %v", err)
	}
	if len(report.Runs) != 1 || len(report.Runs[0].Results) != 1 {
		t.Fatalf("unexpected converted report shape: %+v", report)
	}

	p := newTestParser()
	f, err := p.resultToFinding(
		report.Runs[0].Results[0],
		"rep", "org", "repo", report.Runs[0].Tool.Driver.Name, report.Runs[0].Tool.Driver.Version,
		"", "", nil,
	)
	if err != nil {
		t.Fatalf("resultToFinding: %v", err)
	}
	if f.Severity != "high" || f.Status != "suppressed" || f.SuppressionReason != "Go DFA: bounded enum" {
		t.Fatalf("native severity/status/reason mismatch: %+v", f)
	}
	if f.EstimatedMonthlyCost != 123.45 || f.MetricCardinality == nil || *f.MetricCardinality != 456 {
		t.Fatalf("native economic impact mismatch: cost=%v card=%v", f.EstimatedMonthlyCost, f.MetricCardinality)
	}
	if f.AssumedCardinality == nil || *f.AssumedCardinality != 789 ||
		f.ImpactCardinalityArchetype != "url_path" ||
		f.ImpactAssumptionSource != "archetype_default" ||
		f.ImpactCardinalitySource != "static" ||
		f.ImpactPlatform != "prometheus" ||
		f.ImpactUnitPriceUSD != 0.0065 ||
		f.ImpactPricingSource != "static" ||
		f.ImpactPricingModel != "per_series" ||
		f.ImpactRiskDescription != "Modeled at 789 paths" {
		t.Fatalf("native impact provenance mismatch: %+v", f)
	}
	if f.Confidence != 0.92 || f.EngineConfidence != "HIGH" {
		t.Fatalf("native confidence fields mismatch: confidence=%v engine_confidence=%q", f.Confidence, f.EngineConfidence)
	}
	if f.FilePath != "pkg/http/handler.go" || f.StartLine != 42 || f.CodeSnippet != "counter.WithLabelValues(userID).Inc()" {
		t.Fatalf("native location/snippet mismatch: file=%q line=%d snippet=%q", f.FilePath, f.StartLine, f.CodeSnippet)
	}
	if f.ObservedCardinality == nil || *f.ObservedCardinality != 17 ||
		f.ObservedWindow != "7d" || f.ObservedProvider != "datadog" || f.LCFLStatus != "OBSERVED_BOUNDED" {
		t.Fatalf("native LCFL sidecars mismatch: %+v", f)
	}
}

func TestValidateReportFormatRejectsUnrecognizedJSON(t *testing.T) {
	err := ValidateReportFormat([]byte(`{"a":"lol","b":["ref_1","ref_2"]}`))
	if !errors.Is(err, ErrUnrecognizedReportFormat) {
		t.Fatalf("ValidateReportFormat error=%v, want ErrUnrecognizedReportFormat", err)
	}
}

func TestValidateReportFormatAcceptsEmptyReports(t *testing.T) {
	for _, raw := range [][]byte{
		[]byte(`{"runs":[]}`),
		[]byte(`{"findings":[]}`),
	} {
		if err := ValidateReportFormat(raw); err != nil {
			t.Fatalf("ValidateReportFormat(%s): %v", raw, err)
		}
	}
}

// D2.2: canonical CLI severity must win over the lossy SARIF-level collapse.
func TestSeverityPrefersMetricGuardOverLevel(t *testing.T) {
	p := newTestParser()
	// level=error would collapse to "critical"; metricguard.severity=high.
	f, err := p.resultToFinding(
		mgResult("error", metricGuardProps{Severity: "high"}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if err != nil {
		t.Fatalf("resultToFinding: %v", err)
	}
	if f.Severity != "high" {
		t.Fatalf("expected severity=high (from metricguard.severity), got %q", f.Severity)
	}
}

func TestHistoricalScanTierValuesRemainOpaqueAndAccepted(t *testing.T) {
	p := newTestParser()
	for _, value := range []string{"Community", "PRO", "enterprise", "standard_scan", "deep_scan"} {
		f, err := p.resultToFinding(
			mgResult("warning", metricGuardProps{ScanTier: value}),
			"rep", "org", "repo", "MetricGuard", "1.0.0", "", "", nil,
		)
		if err != nil {
			t.Fatalf("scan_tier=%q rejected: %v", value, err)
		}
		if f.ScanTier != value {
			t.Errorf("scan_tier=%q changed during ingestion: got %q", value, f.ScanTier)
		}
	}
}

func TestSeverityFallsBackToLevelWhenAbsentOrInvalid(t *testing.T) {
	p := newTestParser()
	for _, tc := range []struct {
		mgSeverity string
		want       string
	}{
		{"", "critical"},      // absent -> level=error -> critical
		{"bogus", "critical"}, // invalid -> ignored -> level fallback
		{"medium", "medium"},  // valid -> used
	} {
		f, _ := p.resultToFinding(
			mgResult("error", metricGuardProps{Severity: tc.mgSeverity}),
			"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
		)
		if f.Severity != tc.want {
			t.Fatalf("mgSeverity=%q: want %q got %q", tc.mgSeverity, tc.want, f.Severity)
		}
	}
}

// D2.3: an fp-candidate the classifier promoted to TRUE_DANGER must NOT be
// persisted as suppressed; suppression comes from the explicit final status.
func TestFPCandidateTrueDangerNotSuppressed(t *testing.T) {
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{
			Classification: "true_danger",
			Status:         "open",
			IsSuppressed:   false,
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.Status != "open" {
		t.Fatalf("expected status=open for actionable true_danger, got %q", f.Status)
	}
	if f.Classification != "true_danger" {
		t.Fatalf("expected classification persisted, got %q", f.Classification)
	}
}

func TestExplicitSuppressedStatusHonored(t *testing.T) {
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("warning", metricGuardProps{
			Classification:    "noise",
			Status:            "suppressed",
			IsSuppressed:      true,
			SuppressionReason: "DFA: bounded enum",
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.Status != "suppressed" {
		t.Fatalf("expected status=suppressed, got %q", f.Status)
	}
	if f.SuppressionReason != "DFA: bounded enum" {
		t.Fatalf("expected suppression reason persisted, got %q", f.SuppressionReason)
	}
}

// Older CLI builds send no explicit status — fall back to the (now final)
// is_suppressed boolean so behaviour stays backward-compatible.
func TestLegacyIsSuppressedFallback(t *testing.T) {
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("warning", metricGuardProps{IsSuppressed: true, SuppressionReason: "legacy"}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.Status != "suppressed" {
		t.Fatalf("expected legacy is_suppressed to suppress, got %q", f.Status)
	}
}

// D2.4: Sprint-12 evidence fields round-trip through the parser.
func TestEvidenceFieldsParsed(t *testing.T) {
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{
			SSASink:          "prometheus.NewHistogram",
			MatchedGate:      "ssa_validated_guard",
			APIHint:          "highCardinalityKeyValue",
			CardinalityClass: "unbounded",
			EngineConfidence: "HIGH",
			WhyRisky:         "user_id is unbounded",
			TaintPath:        json.RawMessage(`["handler","buildLabels"]`),
			Evidence:         json.RawMessage(`{"ssa":{"sink":"prometheus.NewHistogram"}}`),
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.SSASink != "prometheus.NewHistogram" || f.MatchedGate != "ssa_validated_guard" {
		t.Fatalf("ssa_sink/matched_gate not parsed: %+v", f)
	}
	if f.APIHint != "highCardinalityKeyValue" || f.CardinalityClass != "unbounded" {
		t.Fatalf("api_hint/cardinality_class not parsed: %+v", f)
	}
	var hops []string
	if err := json.Unmarshal(f.TaintPath, &hops); err != nil || len(hops) != 2 {
		t.Fatalf("taint_path not parsed: %s (%v)", f.TaintPath, err)
	}
}

func TestConfidenceAndEngineConfidenceParsed(t *testing.T) {
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{
			Confidence:       0.97,
			EngineConfidence: "HIGH",
		}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.Confidence != 0.97 {
		t.Fatalf("expected confidence=0.97, got %v", f.Confidence)
	}
	if f.EngineConfidence != "HIGH" {
		t.Fatalf("expected engine_confidence=HIGH, got %q", f.EngineConfidence)
	}
}

func TestSARIFRegionSnippetParsed(t *testing.T) {
	p := newTestParser()
	f, err := p.resultToFinding(
		sarifResult{
			RuleID:  "MG-PY-001",
			Level:   "error",
			Message: sarifMessage{Text: "dynamic label"},
			Locations: []sarifLocation{{
				PhysicalLocation: sarifPhysicalLocation{
					ArtifactLocation: sarifArtifact{URI: "smoke/app/metrics.py"},
					Region: sarifRegion{
						StartLine: 42,
						Snippet:   &sarifSnippet{Text: "REQUESTS.labels(user_id=user_id).inc()"},
					},
				},
			}},
			Properties: sarifProperties{MetricGuard: &metricGuardProps{}},
		},
		"rep", "org", "repo", "MetricGuard", "1.9.1", "", "", nil,
	)
	if err != nil {
		t.Fatalf("resultToFinding: %v", err)
	}
	if f.StartLine != 42 || f.EndLine != 42 {
		t.Fatalf("line range mismatch: start=%d end=%d", f.StartLine, f.EndLine)
	}
	if f.CodeSnippet != "REQUESTS.labels(user_id=user_id).inc()" {
		t.Fatalf("snippet not parsed: %q", f.CodeSnippet)
	}
}

func TestEvidenceDefaultsWhenAbsent(t *testing.T) {
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if string(f.TaintPath) != "[]" {
		t.Fatalf("expected taint_path default [], got %s", f.TaintPath)
	}
	if string(f.Evidence) != "{}" {
		t.Fatalf("expected evidence default {}, got %s", f.Evidence)
	}
}

// D2.5: run-level provenance is the fallback; result-level commit overrides it.
func TestProvenanceRunLevelFallbackAndResultOverride(t *testing.T) {
	p := newTestParser()
	// No result-level commit -> run-level fallback used. Driver version empty
	// here so the run-level engine_version fallback is exercised too.
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{}),
		"rep", "org", "repo", "go-ssa", "", "runcommit", "9.9.9", nil,
	)
	if f.EngineCommit != "runcommit" {
		t.Fatalf("expected run-level commit fallback, got %q", f.EngineCommit)
	}
	if f.EngineVersion != "9.9.9" {
		t.Fatalf("expected run-level version fallback, got %q", f.EngineVersion)
	}
	// Driver version is authoritative when present.
	f3, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "runcommit", "9.9.9", nil,
	)
	if f3.EngineVersion != "1.0.0" {
		t.Fatalf("expected driver version to win, got %q", f3.EngineVersion)
	}
	// Result-level commit overrides run-level.
	f2, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{EngineCommit: "resultcommit"}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "runcommit", "9.9.9", nil,
	)
	if f2.EngineCommit != "resultcommit" {
		t.Fatalf("expected result-level commit override, got %q", f2.EngineCommit)
	}
}

// Evidence schema v3 — proof_depth ingestion.
//
// The column added in migration 046 is nullable with a CHECK over the five
// ProofDepth members. NULL means "the producer did not state a proof depth"
// (any v2 or older payload) and must never be read as pattern_only.

func TestProofDepthParsedFromSchemaV3Payload(t *testing.T) {
	p := newTestParser()
	for _, depth := range []string{
		"validated_flow", "traced_source", "resolved_sink",
		"pattern_only", "not_applicable",
	} {
		f, _ := p.resultToFinding(
			mgResult("error", metricGuardProps{ProofDepth: depth}),
			"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
		)
		if f.ProofDepth != depth {
			t.Fatalf("proof_depth %q not parsed: got %q", depth, f.ProofDepth)
		}
	}
}

func TestProofDepthEmptyForV2Payload(t *testing.T) {
	p := newTestParser()
	// A v2 payload simply omits the key.
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{SSASink: "prometheus.NewHistogram"}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.ProofDepth != "" {
		t.Fatalf("v2 payload must leave proof_depth empty (NULL), got %q", f.ProofDepth)
	}
}

func TestProofDepthOutOfVocabularyIsDropped(t *testing.T) {
	// Dropped to NULL rather than persisted: the column CHECK would otherwise
	// abort the whole upload transaction over one malformed row.
	p := newTestParser()
	f, _ := p.resultToFinding(
		mgResult("error", metricGuardProps{ProofDepth: "totally_proven"}),
		"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
	)
	if f.ProofDepth != "" {
		t.Fatalf("unknown proof_depth must be dropped, got %q", f.ProofDepth)
	}
}

// ---------------------------------------------------------------------------
// R7-015 — baselines match per occurrence, not per line-agnostic fingerprint.
//
// properties.metricguard.fingerprint is shared by the sinks of one
// rule/metric/label identity, per file when that identity is incomplete
// (5,441 of 9,163 Round1057 R7 TRUE_DANGER rows share it
// with another sink). Suppressing on it hides every sink of the fingerprint
// once one is baselined, including a sink added later. The per-occurrence key
// is SARIF partialFingerprints.primaryLocationLineHash — the key the CLI's
// v4 baseline matches on (cli.py _apply_baseline, exact occurrence-key
// membership, no count or fingerprint fallback).
// ---------------------------------------------------------------------------

// twoSinksOneFingerprint decodes a real SARIF document so the pins also cover
// the JSON key the CLI writes (`partialFingerprints.primaryLocationLineHash`).
func twoSinksOneFingerprint(t *testing.T) []sarifResult {
	t.Helper()
	raw := []byte(`{"runs":[{"tool":{"driver":{"name":"MetricGuard","version":"1.9.2"}},"results":[
	  {"ruleId":"MG-GO-SSA-PARAM","level":"error","message":{"text":"sink a"},
	   "locations":[{"physicalLocation":{"artifactLocation":{"uri":"pkg/a.go"},"region":{"startLine":10}}}],
	   "partialFingerprints":{"primaryLocationLineHash":"occ-a"},
	   "properties":{"metricguard":{"fingerprint":"fp-shared","classification":"true_danger","status":"open"}}},
	  {"ruleId":"MG-GO-SSA-PARAM","level":"error","message":{"text":"sink b"},
	   "locations":[{"physicalLocation":{"artifactLocation":{"uri":"pkg/b.go"},"region":{"startLine":20}}}],
	   "partialFingerprints":{"primaryLocationLineHash":"occ-b"},
	   "properties":{"metricguard":{"fingerprint":"fp-shared","classification":"true_danger","status":"open"}}}
	]}]}`)
	report, err := decodeReport(raw)
	if err != nil {
		t.Fatalf("decodeReport: %v", err)
	}
	if len(report.Runs) != 1 || len(report.Runs[0].Results) != 2 {
		t.Fatalf("unexpected report shape: %+v", report)
	}
	return report.Runs[0].Results
}

func toFindings(t *testing.T, results []sarifResult, baseline *baselineSet) []*findingRow {
	t.Helper()
	p := newTestParser()
	out := make([]*findingRow, 0, len(results))
	for _, r := range results {
		f, err := p.resultToFinding(r, "rep", "org", "repo", "MetricGuard", "1.9.2", "", "", baseline)
		if err != nil {
			t.Fatalf("resultToFinding: %v", err)
		}
		out = append(out, f)
	}
	return out
}

func TestOccurrenceKeyParsedFromPartialFingerprints(t *testing.T) {
	fs := toFindings(t, twoSinksOneFingerprint(t), nil)
	if fs[0].OccurrenceKey != "occ-a" || fs[1].OccurrenceKey != "occ-b" {
		t.Fatalf("occurrence keys = %q, %q; want occ-a, occ-b", fs[0].OccurrenceKey, fs[1].OccurrenceKey)
	}
	if fs[0].Fingerprint != "fp-shared" || fs[1].Fingerprint != "fp-shared" {
		t.Fatalf("fingerprints = %q, %q; want fp-shared twice", fs[0].Fingerprint, fs[1].Fingerprint)
	}
}

func TestOccurrenceBaselineSuppressesOnlyTheBaselinedSink(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil, []model.BaselineOccurrence{
		{Fingerprint: "fp-shared", OccurrenceKey: "occ-a"},
	})
	fs := toFindings(t, twoSinksOneFingerprint(t), baseline)
	if fs[0].Status != "suppressed" || fs[0].SuppressionReason != "baseline match" ||
		fs[0].BaselineMatch != BaselineMatchingOccurrence {
		t.Fatalf("baselined sink: status=%q reason=%q match=%q; want suppressed / baseline match / occurrence",
			fs[0].Status, fs[0].SuppressionReason, fs[0].BaselineMatch)
	}
	if fs[1].Status != "open" || fs[1].SuppressionReason != "" || fs[1].BaselineMatch != "" {
		t.Fatalf("never-baselined sink sharing the fingerprint must stay active: status=%q reason=%q match=%q",
			fs[1].Status, fs[1].SuppressionReason, fs[1].BaselineMatch)
	}
}

func TestLegacyFingerprintBaselineSuppressesEverySinkAndDisclosesIt(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, []string{"fp-shared"}, nil)
	fs := toFindings(t, twoSinksOneFingerprint(t), baseline)
	for i, f := range fs {
		if f.Status != "suppressed" || f.SuppressionReason != "baseline match (legacy fingerprint)" ||
			f.BaselineMatch != BaselineMatchingLegacyFingerprint {
			t.Fatalf("row %d: status=%q reason=%q match=%q; want suppressed / baseline match (legacy fingerprint) / legacy_fingerprint",
				i, f.Status, f.SuppressionReason, f.BaselineMatch)
		}
	}
}

// No count or fingerprint fallback: a row whose occurrence key is missing (a
// native-JSON upload) or belongs to another fingerprint is not suppressed by
// an occurrence baseline, even though its fingerprint is baselined.
func TestOccurrenceBaselineHasNoFingerprintFallback(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil, []model.BaselineOccurrence{
		{Fingerprint: "fp-shared", OccurrenceKey: "occ-a"},
	})
	noKey := mgResult("error", metricGuardProps{Fingerprint: "fp-shared", Classification: "true_danger", Status: "open"})
	otherFP := mgResult("error", metricGuardProps{Fingerprint: "fp-other", Classification: "true_danger", Status: "open"})
	otherFP.PartialFingerprints = map[string]string{sarifOccurrenceKeyName: "occ-a"}
	for i, f := range toFindings(t, []sarifResult{noKey, otherFP}, baseline) {
		if f.Status != "open" || f.BaselineMatch != "" {
			t.Fatalf("row %d: status=%q match=%q; want open (no fallback)", i, f.Status, f.BaselineMatch)
		}
	}
}

// Mirrors the CLI's slot.discard: one baselined occurrence suppresses one
// current row, so a literal duplicate of the same (fingerprint, key) pair in
// the same upload is reported rather than absorbed.
func TestOccurrenceBaselineConsumesEachPairOnce(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil, []model.BaselineOccurrence{
		{Fingerprint: "fp-shared", OccurrenceKey: "occ-a"},
	})
	results := twoSinksOneFingerprint(t)
	dup := results[0]
	fs := toFindings(t, []sarifResult{results[0], dup}, baseline)
	if fs[0].Status != "suppressed" || fs[1].Status != "open" {
		t.Fatalf("duplicate pair: statuses %q, %q; want suppressed, open", fs[0].Status, fs[1].Status)
	}
}

// A row the producer already suppressed keeps its own reason and does not
// spend the baselined occurrence.
func TestOccurrenceBaselineSkipsAlreadySuppressedRows(t *testing.T) {
	baseline := newBaselineSet("main", BaselineSourceUploadBranch, nil, []model.BaselineOccurrence{
		{Fingerprint: "fp-shared", OccurrenceKey: "occ-a"},
	})
	results := twoSinksOneFingerprint(t)
	noise := results[0]
	mg := *noise.Properties.MetricGuard
	mg.Status = "suppressed"
	mg.Classification = "noise"
	mg.SuppressionReason = "Go DFA: bounded enum"
	noise.Properties.MetricGuard = &mg
	fs := toFindings(t, []sarifResult{noise, results[0]}, baseline)
	if fs[0].SuppressionReason != "Go DFA: bounded enum" || fs[0].BaselineMatch != "" {
		t.Fatalf("noise row: reason=%q match=%q; want its own reason, no baseline match", fs[0].SuppressionReason, fs[0].BaselineMatch)
	}
	if fs[1].Status != "suppressed" || fs[1].BaselineMatch != BaselineMatchingOccurrence {
		t.Fatalf("baselined actionable row: status=%q match=%q; want suppressed / occurrence", fs[1].Status, fs[1].BaselineMatch)
	}
}

func TestBaselineBranchCandidates(t *testing.T) {
	cases := []struct {
		upload, primary, fallback string
	}{
		{"feature/x", "feature/x", model.DefaultBaselineBranch},
		{"release", "release", model.DefaultBaselineBranch},
		{"", model.DefaultBaselineBranch, model.DefaultBaselineBranch},
		{"  ", model.DefaultBaselineBranch, model.DefaultBaselineBranch},
		{model.DefaultBaselineBranch, model.DefaultBaselineBranch, model.DefaultBaselineBranch},
	}
	for _, tc := range cases {
		primary, fallback := baselineBranchCandidates(tc.upload)
		if primary != tc.primary || fallback != tc.fallback {
			t.Fatalf("baselineBranchCandidates(%q) = %q, %q; want %q, %q",
				tc.upload, primary, fallback, tc.primary, tc.fallback)
		}
	}
}

// R7-015 conditions C1: occurrence keys count only while they belong to the
// row's latest upload (same NOW() for occurrence_keys_created_at and
// created_at). Any other state — no keys, no key timestamp, a key timestamp
// from an earlier upload — is not current.
func TestOccurrenceKeysCurrent(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Microsecond)
	earlier := now.Add(-time.Second)
	keys := []byte(`[{"fingerprint":"fp","occurrence_key":"k"}]`)
	cases := []struct {
		name      string
		keys      []byte
		keysAt    *time.Time
		createdAt time.Time
		want      bool
	}{
		{"same upload", keys, &now, now, true},
		{"old writer moved created_at", keys, &earlier, now, false},
		{"keys without timestamp", keys, nil, now, false},
		{"legacy row (no keys)", nil, &now, now, false},
	}
	for _, tc := range cases {
		if got := OccurrenceKeysCurrent(tc.keys, tc.keysAt, tc.createdAt); got != tc.want {
			t.Fatalf("%s: OccurrenceKeysCurrent = %v, want %v", tc.name, got, tc.want)
		}
	}
}

// R7-015 conditions C3: an actionable row with no occurrence key under an
// occurrence baseline is flagged (it can never match); under a legacy
// baseline, or when already suppressed, it is not.
func TestUnkeyedRowFlaggedOnlyUnderOccurrenceBaseline(t *testing.T) {
	noKey := mgResult("error", metricGuardProps{Fingerprint: "fp-shared", Classification: "true_danger", Status: "open"})
	noise := mgResult("warning", metricGuardProps{Fingerprint: "fp-shared", Classification: "noise", Status: "suppressed"})
	occ := newBaselineSet("main", BaselineSourceUploadBranch, nil, []model.BaselineOccurrence{
		{Fingerprint: "fp-shared", OccurrenceKey: "occ-a"},
	})
	fs := toFindings(t, []sarifResult{noKey, noise}, occ)
	if !fs[0].BaselineUnkeyed || fs[1].BaselineUnkeyed {
		t.Fatalf("occurrence baseline: unkeyed flags = %v, %v; want true (actionable), false (already suppressed)",
			fs[0].BaselineUnkeyed, fs[1].BaselineUnkeyed)
	}
	legacy := newBaselineSet("main", BaselineSourceUploadBranch, []string{"fp-other"}, nil)
	if f := toFindings(t, []sarifResult{noKey}, legacy)[0]; f.BaselineUnkeyed {
		t.Fatalf("legacy baseline must not flag unkeyed rows")
	}
}
