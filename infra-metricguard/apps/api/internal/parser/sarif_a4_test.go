package parser

import (
	"testing"
)

// R934-FOLLOWUP Phase 7 §E A4 (REP-002 remediation safety) — SaaS Go
// parser round-trips ``code_after_safe`` and ``report_status`` from the
// SARIF ``mg_props["remediation"]`` block onto findingRow.  This pins
// the cross-language schema contract: the engine emits the two new
// fields (`metricguard/reporters/sarif_exporter.py:921` block), the
// parser MUST decode them, and the field types match (bool / string).
//
// Persistence to the findings table is a separate migration (see
// `findingRow.CodeAfterSafe` / `findingRow.ReportStatus` comments in
// sarif.go); this test exercises the parse path only so the migration
// can land without re-touching the parser.
func TestRemediationCodeAfterSafeRoundtripsFromMgProps(t *testing.T) {
	p := newTestParser()
	for _, tc := range []struct {
		name        string
		safe        bool
		want        bool
	}{
		{"safe-true", true, true},
		{"safe-false", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, err := p.resultToFinding(
				mgResult("error", metricGuardProps{
					Remediation: &remediation{
						Description:   "Use a bounded label value (const set or enum).",
						CodeBefore:    flexString("counter.WithLabelValues(userID).Inc()"),
						CodeAfter:     flexString("counter.WithLabelValues(role).Inc()"),
						CodeAfterSafe: tc.safe,
					},
				}),
				"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
			)
			if err != nil {
				t.Fatalf("resultToFinding: %v", err)
			}
			if f.CodeAfterSafe != tc.want {
				t.Fatalf("CodeAfterSafe round-trip: want %v, got %v",
					tc.want, f.CodeAfterSafe)
			}
			// Companion: CodeAfter still round-trips even when CodeAfterSafe=false.
			// (The engine elides CodeAfter to "" at the SARIF layer when not safe;
			// the parser passes through whatever is in the document.)
			if string(f.CodeAfter) != "counter.WithLabelValues(role).Inc()" {
				t.Fatalf("CodeAfter passthrough lost: got %q", f.CodeAfter)
			}
		})
	}
}

// R934-FOLLOWUP Phase 7 §D A3 (REP-001 reporter parity drift) cross-cut:
// the ``report_status`` sidecar from RemediationSuggestion round-trips
// onto findingRow.  Pins the unsafe-clear case (the most likely value
// the SaaS dashboard will encounter once Step 5a.9 has run).
func TestRemediationReportStatusRoundtripsFromMgProps(t *testing.T) {
	p := newTestParser()
	for _, tc := range []struct {
		name string
		in   string
		want string
	}{
		{"empty-default", "", ""},
		{"unsafe-cleared", "unsafe_remediation_cleared", "unsafe_remediation_cleared"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, err := p.resultToFinding(
				mgResult("error", metricGuardProps{
					Remediation: &remediation{
						Description:  "Use a bounded label value.",
						ReportStatus: tc.in,
					},
				}),
				"rep", "org", "repo", "go-ssa", "1.0.0", "", "", nil,
			)
			if err != nil {
				t.Fatalf("resultToFinding: %v", err)
			}
			if f.ReportStatus != tc.want {
				t.Fatalf("ReportStatus round-trip: want %q, got %q",
					tc.want, f.ReportStatus)
			}
		})
	}
}
