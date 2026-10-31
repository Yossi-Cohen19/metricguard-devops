package parser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/metricguard/api/internal/model"
)

// ErrUnrecognizedReportFormat means the report is valid JSON but not SARIF or native MetricGuard JSON.
var ErrUnrecognizedReportFormat = errors.New("unrecognized report format")

// DB is the subset of the connection pool the parser needs. Both
// *pgxpool.Pool (the master/BYPASSRLS pool) and handler.OrgScopedDB (the
// RLS-scoped pool, INFRA-004) satisfy it structurally, so the SARIF handler can
// route tenant finding/team writes through the scoped pool when the RLS app
// role is configured — the DB then enforces tenant isolation on the highest-risk
// ingestion path. The org id for scoping is read from the ctx passed to Parse.
type DB interface {
	Begin(ctx context.Context) (pgx.Tx, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// SARIFParser extracts findings from raw SARIF JSON and stores them in the database.
type SARIFParser struct {
	db  DB
	log *slog.Logger
}

// NewSARIFParser creates a new parser.
func NewSARIFParser(db DB, log *slog.Logger) *SARIFParser {
	return &SARIFParser{db: db, log: log}
}

// ParseResult contains the outcome of a SARIF parsing operation.
type ParseResult struct {
	IdentityAliasRefusals []string
	FindingsInserted      int
	SkippedResults        int
	ParseState            model.ReportParseState
	TeamsUpserted         int
	Suppressed            int
	CriticalCount         int
	HighCount             int
	MediumCount           int
	LowCount              int
	InfoCount             int
	TotalCost             float64
	// TotalCost sums only STATED estimates (withheld rows store 0), so it is
	// a partial sum whenever either counter below is non-zero. Alert surfaces
	// must disclose that instead of presenting the sum as complete.
	CostWithheldCount int   // producer stated cost_withheld=true
	CostUnknownCount  int   // no cost-availability statement (legacy uploads)
	PolicyPassed      *bool // nil if no policy in SARIF
	// Baseline disclosure. BaselineSource is "" when no baseline applied,
	// BaselineSourceUploadBranch when the upload's own branch had one, and
	// BaselineSourceDefaultBranch when the upload fell back to the default
	// branch's baseline. BaselineMatching names the matching contract of the
	// applied baseline (per occurrence, or legacy fingerprint membership).
	BaselineBranch     string
	BaselineSource     string
	BaselineMatching   string
	BaselineSuppressed int
	// BaselineLegacyFingerprintMatches counts findings suppressed by a legacy
	// fingerprint-only baseline — every one may be a DIFFERENT sink of the
	// same rule/metric/label than the one baselined, so a non-zero count is
	// the signal to re-upload the baseline with occurrence keys.
	BaselineLegacyFingerprintMatches int
	// BaselineOccurrenceKeysStale: the applied row carries occurrence keys
	// written by an EARLIER upload than its current fingerprint list (an API
	// version without occurrence support upserted it since), so the keys were
	// ignored and the row was matched as a legacy fingerprint baseline.
	BaselineOccurrenceKeysStale bool
	// BaselineRowsWithoutOccurrenceKey counts actionable rows that carried no
	// occurrence key under an occurrence baseline: they can never match it.
	BaselineRowsWithoutOccurrenceKey int
	// No-baseline disclosure. BaselineMissed is true when the lookup ran
	// cleanly and found no baseline for BaselineLookupBranch or the default
	// branch; BaselineBranchesStored lists (sorted, at most
	// baselineBranchesListed) the branches of this repository that DO have a
	// baseline, and BaselineBranchesStoredTotal counts all of them.
	BaselineMissed              bool
	BaselineLookupBranch        string
	BaselineBranchesStored      []string
	BaselineBranchesStoredTotal int
}

// Baseline disclosure values carried on ParseResult.
const (
	BaselineSourceUploadBranch  = "upload_branch"
	BaselineSourceDefaultBranch = "default_branch"

	BaselineMatchingOccurrence        = "occurrence"
	BaselineMatchingLegacyFingerprint = "legacy_fingerprint"
)

// Suppression reasons stamped by baseline matching.
const (
	baselineReasonOccurrence        = "baseline match"
	baselineReasonLegacyFingerprint = "baseline match (legacy fingerprint)"
)

// sarifReport is the top-level SARIF 2.1.0 structure (subset we care about).
type sarifReport struct {
	Runs []sarifRun `json:"runs"`
}

type nativeReport struct {
	Findings      []nativeFinding `json:"findings"`
	EngineName    string          `json:"engine_name,omitempty"`
	EngineVersion string          `json:"engine_version,omitempty"`
	EngineCommit  string          `json:"engine_commit,omitempty"`
}

type nativeFinding struct {
	RuleID                       string          `json:"rule_id"`
	Severity                     string          `json:"severity"`
	Message                      string          `json:"message"`
	FilePath                     string          `json:"file_path"`
	LineNumber                   int             `json:"line_number"`
	EndLine                      int             `json:"end_line"`
	CodeSnippet                  string          `json:"code_snippet,omitempty"`
	OffendingCodeSnippet         string          `json:"offending_code_snippet,omitempty"`
	Confidence                   float64         `json:"confidence"`
	ConfidenceScore              float64         `json:"confidence_score"`
	Engine                       string          `json:"engine,omitempty"`
	EngineVersion                string          `json:"engine_version,omitempty"`
	EngineCommit                 string          `json:"engine_commit,omitempty"`
	EconomicImpact               *nativeEconomic `json:"economic_impact,omitempty"`
	DFATrace                     json.RawMessage `json:"dfa_trace,omitempty"`
	Remediation                  *remediation    `json:"remediation,omitempty"`
	RemediationHint              string          `json:"remediation_hint,omitempty"`
	Fingerprint                  string          `json:"fingerprint,omitempty"`
	OccurrenceKey                string          `json:"occurrence_key,omitempty"`
	BaselineFingerprintPrevious  string          `json:"baseline_fingerprint_previous,omitempty"`
	BaselineFingerprintsPrevious []string        `json:"baseline_fingerprints_previous,omitempty"`
	FingerprintMigrationKind     string          `json:"fingerprint_migration_kind,omitempty"`
	Owner                        string          `json:"owner,omitempty"`
	MetricName                   string          `json:"metric_name,omitempty"`
	LabelName                    string          `json:"label_name,omitempty"`
	LabelOrTagName               string          `json:"label_or_tag_name,omitempty"`
	ScanTier                     string          `json:"scan_tier,omitempty"`
	Category                     string          `json:"category,omitempty"`
	IsSuppressed                 bool            `json:"is_suppressed,omitempty"`
	BaselineSuppressed           bool            `json:"baseline_suppressed,omitempty"`
	InlineSuppressed             bool            `json:"inline_suppressed,omitempty"`
	SuppressionReason            string          `json:"suppression_reason,omitempty"`
	FalsePositiveReason          string          `json:"false_positive_reason,omitempty"`
	DFAFPReason                  string          `json:"dfa_fp_reason,omitempty"`
	Classification               string          `json:"classification,omitempty"`
	SignalClassification         string          `json:"signal_classification,omitempty"`
	Status                       string          `json:"status,omitempty"`
	SSASink                      string          `json:"ssa_sink,omitempty"`
	TaintPath                    json.RawMessage `json:"taint_path,omitempty"`
	MatchedGate                  string          `json:"matched_gate,omitempty"`
	APIHint                      string          `json:"api_hint,omitempty"`
	CardinalityClass             string          `json:"cardinality_class,omitempty"`
	EngineConfidence             string          `json:"engine_confidence,omitempty"`
	WhyRisky                     string          `json:"why_risky,omitempty"`
	Evidence                     json.RawMessage `json:"evidence,omitempty"`
	FixEffort                    string          `json:"fix_effort,omitempty"`
	ObservedCardinality          *int64          `json:"observed_cardinality,omitempty"`
	ObservedWindow               string          `json:"observed_window,omitempty"`
	ObservedProvider             string          `json:"observed_provider,omitempty"`
	LCFLStatus                   string          `json:"lcfl_status,omitempty"`
}

// nativeEconomic mirrors the CLI's native JSON “economic_impact“ block.
//
// The monetary fields are POINTERS on purpose. The producer emits JSON
// “null“ for an estimate it deliberately WITHHELD. Decoding “null“ into a
// bare float64 does NOT error — encoding/json documents null as a no-op for
// non-pointer targets, so the field silently keeps its zero value and the
// withhold arrives as a confident $0.00 with no error anywhere to notice.
// That silent collapse is the defect; a pointer is the only shape that keeps
// "withheld" (nil) distinguishable from "priced at zero" (&0.0).
// Same idiom as ObservedCardinality *int64 above.
// The series/cardinality fields are pointers for the same reason: the
// producer emits JSON “null“ when the series estimate is WITHHELD, and a
// bare int would silently collapse that null into a confident 0-series
// blast radius. nil = withheld/absent; &0 = a genuine measured zero.
type nativeEconomic struct {
	EstimatedMonthlyCostUSD *float64 `json:"estimated_monthly_cost_usd"`
	EstimatedMonthlyCost    *float64 `json:"estimated_monthly_cost"`
	MetricCardinality       *int64   `json:"metric_cardinality"`
	EstimatedSeriesIncrease *int64   `json:"estimated_series_increase"`
	AssumedCardinality      *int64   `json:"assumed_cardinality"`
	CardinalityArchetype    string   `json:"cardinality_archetype"`
	AssumptionSource        string   `json:"assumption_source"`
	CardinalitySource       string   `json:"cardinality_source"`
	Platform                string   `json:"platform"`
	UnitPriceUSD            *float64 `json:"unit_price_usd"`
	PricingSource           string   `json:"pricing_source"`
	PricingModel            string   `json:"pricing_model"`
	RiskDescription         string   `json:"risk_description"`
}

type sarifRun struct {
	Tool       sarifTool       `json:"tool"`
	Results    []sarifResult   `json:"results"`
	Properties json.RawMessage `json:"properties,omitempty"`
}

type sarifTool struct {
	Driver sarifDriver `json:"driver"`
}

type sarifDriver struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

type sarifResult struct {
	RuleID     string          `json:"ruleId"`
	Level      string          `json:"level"`
	Message    sarifMessage    `json:"message"`
	Locations  []sarifLocation `json:"locations"`
	Properties sarifProperties `json:"properties"`
	// PartialFingerprints carries the per-sink occurrence identity. The CLI
	// writes `primaryLocationLineHash` (metricguard/reporters/sarif_exporter.py,
	// core/content_identity.primary_location_line_hash): a shift-stable content
	// hash of the sink line, distinct per occurrence even for byte-identical
	// sinks. It is the key baselines match on; properties.metricguard.fingerprint
	// is line-agnostic and shared by the sinks of one rule/metric/label
	// identity (per file when that identity is incomplete).
	PartialFingerprints map[string]string `json:"partialFingerprints,omitempty"`
}

// sarifOccurrenceKeyName is the partialFingerprints key the CLI stamps with
// the per-occurrence content hash.
const sarifOccurrenceKeyName = "primaryLocationLineHash"

type sarifMessage struct {
	Text string `json:"text"`
}

type sarifLocation struct {
	PhysicalLocation sarifPhysicalLocation `json:"physicalLocation"`
}

type sarifPhysicalLocation struct {
	ArtifactLocation sarifArtifact `json:"artifactLocation"`
	Region           sarifRegion   `json:"region"`
}

type sarifArtifact struct {
	URI string `json:"uri"`
}

type sarifRegion struct {
	StartLine int           `json:"startLine"`
	EndLine   int           `json:"endLine"`
	Snippet   *sarifSnippet `json:"snippet,omitempty"`
}

type sarifSnippet struct {
	Text string `json:"text"`
}

type sarifProperties struct {
	MetricGuard *metricGuardProps `json:"metricguard,omitempty"`
}

type metricGuardProps struct {
	Confidence    float64 `json:"confidence"`
	Engine        string  `json:"engine"`
	EngineVersion string  `json:"engine_version"`
	// G4-11: per-finding scanner commit (git rev-parse HEAD baked at
	// `metricguard` build time via -ldflags / setup.py). Older CLI
	// builds without the embed write an empty string; the column
	// DEFAULT '' on the SaaS side accepts that.
	EngineCommit                 string          `json:"engine_commit,omitempty"`
	EconomicImpact               *economicImpact `json:"economic_impact,omitempty"`
	DFATrace                     json.RawMessage `json:"dfa_trace,omitempty"`
	Remediation                  *remediation    `json:"remediation,omitempty"`
	RemediationHint              string          `json:"remediation_hint"`
	Fingerprint                  string          `json:"fingerprint,omitempty"`
	BaselineFingerprintPrevious  string          `json:"baseline_fingerprint_previous,omitempty"`
	BaselineFingerprintsPrevious []string        `json:"baseline_fingerprints_previous,omitempty"`
	FingerprintMigrationKind     string          `json:"fingerprint_migration_kind,omitempty"`
	Owner                        string          `json:"owner,omitempty"`
	MetricName                   string          `json:"metric_name,omitempty"`
	// G1-02 / D1: the engine currently emits `label_or_tag_name` in SARIF
	// (`metricguard/reporters/sarif_exporter.py`). Sprint 38 (D1) renames
	// that field to `label_name` engine-side; until then we accept both
	// JSON keys and coalesce them in resultToFinding. Without this,
	// `findings.label_name` would be empty for every uploaded finding.
	LabelName         string `json:"label_name,omitempty"`
	LabelOrTagName    string `json:"label_or_tag_name,omitempty"`
	ScanTier          string `json:"scan_tier,omitempty"`
	Category          string `json:"category,omitempty"`
	IsSuppressed      bool   `json:"is_suppressed,omitempty"`
	SuppressionReason string `json:"suppression_reason,omitempty"`
	// D2.2: canonical CLI severity (critical/high/medium/low/info). The SARIF
	// `level` vocabulary collapses CRITICAL and HIGH to `error`, so prefer this
	// when present and valid, falling back to levelToSeverity(level) otherwise.
	Severity string `json:"severity,omitempty"`
	// D2.3: explicit final classification + lifecycle status. `is_suppressed`
	// now means FINAL suppression (noise/inline/baseline), not the fp-candidate
	// heuristic; `status` is authoritative when present so an actionable
	// true_danger / needs_review finding is never persisted as suppressed.
	Classification string `json:"classification,omitempty"`
	Status         string `json:"status,omitempty"`
	// D2.4: Sprint-12 structured evidence carried from the scanner so the
	// dashboard can show WHY a finding fired (no fabrication when empty).
	SSASink          string          `json:"ssa_sink,omitempty"`
	TaintPath        json.RawMessage `json:"taint_path,omitempty"`
	MatchedGate      string          `json:"matched_gate,omitempty"`
	APIHint          string          `json:"api_hint,omitempty"`
	CardinalityClass string          `json:"cardinality_class,omitempty"`
	EngineConfidence string          `json:"engine_confidence,omitempty"`
	WhyRisky         string          `json:"why_risky,omitempty"`
	Evidence         json.RawMessage `json:"evidence,omitempty"`
	// Evidence schema v3: how much of the source -> sink chain the scanner
	// actually proved (validated_flow | traced_source | resolved_sink |
	// pattern_only | not_applicable). Severity is the rule's static risk
	// class and carries no proof strength, so this is the only field that
	// answers "how sure is it?". v2 and older payloads omit the key → empty
	// string here → NULL in the migration-046 column, meaning "the producer
	// did not state one", never "pattern_only".
	ProofDepth string `json:"proof_depth,omitempty"`
	// rank=49: scanner-emitted ROI bucket (low|medium|high). Drives the
	// dashboard Quick Wins ranking; absent / unknown values fall through to
	// 'medium'.
	FixEffort string `json:"fix_effort,omitempty"`
	// Wave-2 LCFL — live observed cardinality bag stamped by the
	// scanner's Step 5i pass. See engines/lcfl/pass_runner.py and the
	// SARIF exporter for the emission contract. Pre-Wave-2 SARIFs omit
	// this entirely → fields read as nil/empty here and the DB columns
	// (added in migration 023) store NULL.
	LCFL *lcflProps `json:"lcfl,omitempty"`
}

// lcflProps mirrors metricguard.engines.lcfl serialised under
// properties.metricguard.lcfl in SARIF.
type lcflProps struct {
	Status      string `json:"status,omitempty"`
	Cardinality *int64 `json:"cardinality,omitempty"`
	Window      string `json:"window,omitempty"`
	Provider    string `json:"provider,omitempty"`
}

// economicImpact mirrors “properties.metricguard.economic_impact“ in SARIF.
// Monetary AND series/cardinality fields are pointers for the same reason as
// nativeEconomic above: the exporter emits “null“ for a WITHHELD estimate,
// and nil must not be silently collapsed into a real $0 or 0-series count.
type economicImpact struct {
	EstimatedMonthlyCost *float64 `json:"estimated_monthly_cost"`
	MetricCardinality    *int64   `json:"metric_cardinality"`
	AssumedCardinality   *int64   `json:"assumed_cardinality"`
	CardinalityArchetype string   `json:"cardinality_archetype"`
	AssumptionSource     string   `json:"assumption_source"`
	CardinalitySource    string   `json:"cardinality_source"`
	Platform             string   `json:"platform"`
	UnitPriceUSD         *float64 `json:"unit_price_usd"`
	PricingSource        string   `json:"pricing_source"`
	PricingModel         string   `json:"pricing_model"`
	RiskDescription      string   `json:"risk_description"`
}

// flexString accepts either a JSON string or an array of strings, joining
// the array with newlines on decode. The CLI's SARIF exporter emits
// code_before/code_after as multi-line code blocks (array of lines), but
// the original schema accepted only strings. Tolerate both shapes so the
// parser doesn't fail on legitimate uploads.
type flexString string

func (s *flexString) UnmarshalJSON(data []byte) error {
	if len(data) == 0 || string(data) == "null" {
		*s = ""
		return nil
	}
	switch data[0] {
	case '"':
		var v string
		if err := json.Unmarshal(data, &v); err != nil {
			return err
		}
		*s = flexString(v)
		return nil
	case '[':
		var lines []string
		if err := json.Unmarshal(data, &lines); err != nil {
			return err
		}
		*s = flexString(strings.Join(lines, "\n"))
		return nil
	default:
		// Numbers / booleans / objects fall through to "" — never panic on
		// an unexpected shape, just drop the field.
		*s = ""
		return nil
	}
}

type remediation struct {
	Description flexString `json:"description"`
	CodeBefore  flexString `json:"code_before"`
	CodeAfter   flexString `json:"code_after"`
	// R934-FOLLOWUP Phase 7 §E A4 (REP-002 remediation safety): the
	// engine's safety-gate verdict on the captured ``code_after``.
	// Engine sets True only when the patch survived
	// ``compute_source_context_status(finding) is None`` AND
	// no ``_UNSAFE_PLACEHOLDERS`` substring is present. Defaults
	// False on every RemediationSuggestion constructed outside the
	// engine's safe-patch branch, so a SARIF document built by a
	// non-MetricGuard tool that happens to set ``code_after`` is
	// not treated as machine-safe.
	CodeAfterSafe bool `json:"code_after_safe"`
	// R934-FOLLOWUP Phase 7 §D A3 (REP-001 reporter parity drift):
	// sidecar that records WHY ``code_before`` / ``code_after``
	// were cleared post-emission.  Empty string when the
	// remediation is intact or was never produced;
	// ``unsafe_remediation_cleared`` when Step 5a.9's
	// unsafe-remediation gate pair-cleared both fields.  The SaaS
	// dashboard can render "machine-fix unavailable (unsafe
	// context)" rather than treating an absent patch as "no
	// remediation needed."
	ReportStatus string `json:"report_status,omitempty"`
}

// sarifRunProperties holds run-level MetricGuard extensions (policy results, etc.)
type sarifRunProperties struct {
	MetricGuard *runMetricGuardProps `json:"metricguard,omitempty"`
}

type runMetricGuardProps struct {
	PolicyResult *policyResultProps `json:"policy_result,omitempty"`
	Edition      string             `json:"edition,omitempty"`
	// D2.5: run-level engine/run provenance. Result-level properties take
	// precedence; these are the fallback when a finding omits its own commit.
	EngineCommit  string `json:"engine_commit,omitempty"`
	EngineVersion string `json:"engine_version,omitempty"`
}

// validSeverities is the canonical MetricGuard severity vocabulary. A
// `properties.metricguard.severity` value outside this set is ignored in favour
// of the SARIF-level fallback so a malformed upload can't poison the column.
var validSeverities = map[string]bool{
	"critical": true, "high": true, "medium": true, "low": true, "info": true,
}

// validProofDepths mirrors metricguard.models.finding.ProofDepth and the
// findings_proof_depth_check constraint from migration 046. Kept in lockstep
// with both; an unrecognised value is dropped to NULL rather than persisted.
var validProofDepths = map[string]bool{
	"validated_flow": true,
	"traced_source":  true,
	"resolved_sink":  true,
	"pattern_only":   true,
	"not_applicable": true,
}

type policyResultProps struct {
	Passed bool `json:"passed"`
	// policy_hash is intentionally not parsed: the CLI no longer emits it
	// (no real policy-file hash is computed engine-side, so an empty string
	// would be fake provenance). The policy_results.policy_hash column keeps
	// its DEFAULT '' until a real hash design lands.
	Violations []json.RawMessage `json:"violations"`
}

func decodeReport(rawReport []byte) (*sarifReport, error) {
	var probe struct {
		Runs     *json.RawMessage `json:"runs"`
		Findings *json.RawMessage `json:"findings"`
	}
	if err := json.Unmarshal(rawReport, &probe); err != nil {
		return nil, fmt.Errorf("parsing report JSON: %w", err)
	}
	if probe.Runs != nil {
		var report sarifReport
		if err := json.Unmarshal(rawReport, &report); err != nil {
			return nil, fmt.Errorf("parsing SARIF JSON: %w", err)
		}
		return &report, nil
	}
	if probe.Findings != nil {
		var report nativeReport
		if err := json.Unmarshal(rawReport, &report); err != nil {
			return nil, fmt.Errorf("parsing native MetricGuard JSON: %w", err)
		}
		return nativeToSARIF(report), nil
	}
	return nil, fmt.Errorf("%w: expected SARIF runs or native MetricGuard findings", ErrUnrecognizedReportFormat)
}

// ValidateReportFormat verifies that rawReport is either SARIF or native MetricGuard JSON.
func ValidateReportFormat(rawReport []byte) error {
	_, err := decodeReport(rawReport)
	return err
}

// IsUnrecognizedReportFormat reports whether err means the top-level report shape is unknown.
func IsUnrecognizedReportFormat(err error) bool {
	return errors.Is(err, ErrUnrecognizedReportFormat)
}

func nativeToSARIF(report nativeReport) *sarifReport {
	engineName := report.EngineName
	if strings.TrimSpace(engineName) == "" {
		engineName = "MetricGuard"
	}
	run := sarifRun{
		Tool: sarifTool{Driver: sarifDriver{
			Name:    engineName,
			Version: report.EngineVersion,
		}},
		Results: make([]sarifResult, 0, len(report.Findings)),
	}
	if report.EngineCommit != "" || report.EngineVersion != "" {
		raw, _ := json.Marshal(sarifRunProperties{MetricGuard: &runMetricGuardProps{
			EngineCommit:  report.EngineCommit,
			EngineVersion: report.EngineVersion,
		}})
		run.Properties = raw
	}
	for _, f := range report.Findings {
		run.Results = append(run.Results, nativeFindingToSARIFResult(f))
	}
	return &sarifReport{Runs: []sarifRun{run}}
}

func nativeFindingToSARIFResult(f nativeFinding) sarifResult {
	line := f.LineNumber
	if line == 0 {
		line = 1
	}
	endLine := f.EndLine
	if endLine == 0 {
		endLine = line
	}
	snippet := f.CodeSnippet
	if snippet == "" {
		snippet = f.OffendingCodeSnippet
	}
	confidence := f.Confidence
	if confidence == 0 && f.ConfidenceScore > 0 {
		confidence = f.ConfidenceScore
		if confidence > 1 {
			confidence = confidence / 100
		}
	}
	classification := f.Classification
	if classification == "" {
		classification = f.SignalClassification
	}
	status := f.Status
	if status == "" {
		switch strings.ToLower(classification) {
		case "noise":
			status = "suppressed"
		default:
			status = "open"
		}
	}
	isSuppressed := f.IsSuppressed || f.BaselineSuppressed || f.InlineSuppressed || status == "suppressed"
	suppressionReason := f.SuppressionReason
	if suppressionReason == "" {
		suppressionReason = f.FalsePositiveReason
	}
	if suppressionReason == "" {
		suppressionReason = f.DFAFPReason
	}
	mg := &metricGuardProps{
		Confidence:                   confidence,
		Engine:                       f.Engine,
		EngineVersion:                f.EngineVersion,
		EngineCommit:                 f.EngineCommit,
		DFATrace:                     f.DFATrace,
		Remediation:                  f.Remediation,
		RemediationHint:              f.RemediationHint,
		Fingerprint:                  f.Fingerprint,
		BaselineFingerprintPrevious:  f.BaselineFingerprintPrevious,
		BaselineFingerprintsPrevious: f.BaselineFingerprintsPrevious,
		FingerprintMigrationKind:     f.FingerprintMigrationKind,
		Owner:                        f.Owner,
		MetricName:                   f.MetricName,
		LabelName:                    f.LabelName,
		LabelOrTagName:               f.LabelOrTagName,
		ScanTier:                     f.ScanTier,
		Category:                     f.Category,
		IsSuppressed:                 isSuppressed,
		SuppressionReason:            suppressionReason,
		Severity:                     strings.ToLower(f.Severity),
		Classification:               classification,
		Status:                       status,
		SSASink:                      f.SSASink,
		TaintPath:                    f.TaintPath,
		MatchedGate:                  f.MatchedGate,
		APIHint:                      f.APIHint,
		CardinalityClass:             f.CardinalityClass,
		EngineConfidence:             f.EngineConfidence,
		WhyRisky:                     f.WhyRisky,
		Evidence:                     f.Evidence,
		FixEffort:                    f.FixEffort,
	}
	if f.EconomicImpact != nil {
		// Prefer whichever monetary key the producer actually SET. A nil
		// pointer means "withheld", so it must fall through to the other key
		// rather than be treated as a zero that needs replacing — the old
		// ``cost == 0`` test could not tell a withheld estimate from a
		// genuine $0 and would overwrite the former.
		cost := f.EconomicImpact.EstimatedMonthlyCost
		if cost == nil {
			cost = f.EconomicImpact.EstimatedMonthlyCostUSD
		}
		// nil (absent or JSON null = withheld) falls through to the next
		// key; a present 0 is a genuine measured zero and must NOT trigger
		// the fallback — the old ``== 0`` sentinel conflated the two, the
		// same collapse the monetary comment above describes.
		cardinality := f.EconomicImpact.MetricCardinality
		if cardinality == nil {
			cardinality = f.EconomicImpact.EstimatedSeriesIncrease
		}
		assumedCardinality := f.EconomicImpact.AssumedCardinality
		if assumedCardinality == nil {
			assumedCardinality = cardinality
		}
		mg.EconomicImpact = &economicImpact{
			EstimatedMonthlyCost: cost,
			MetricCardinality:    cardinality,
			AssumedCardinality:   assumedCardinality,
			CardinalityArchetype: f.EconomicImpact.CardinalityArchetype,
			AssumptionSource:     f.EconomicImpact.AssumptionSource,
			CardinalitySource:    f.EconomicImpact.CardinalitySource,
			Platform:             f.EconomicImpact.Platform,
			UnitPriceUSD:         f.EconomicImpact.UnitPriceUSD,
			PricingSource:        f.EconomicImpact.PricingSource,
			PricingModel:         f.EconomicImpact.PricingModel,
			RiskDescription:      f.EconomicImpact.RiskDescription,
		}
	}
	if f.LCFLStatus != "" || f.ObservedCardinality != nil || f.ObservedWindow != "" || f.ObservedProvider != "" {
		mg.LCFL = &lcflProps{
			Status:      f.LCFLStatus,
			Cardinality: f.ObservedCardinality,
			Window:      f.ObservedWindow,
			Provider:    f.ObservedProvider,
		}
	}
	region := sarifRegion{StartLine: line, EndLine: endLine}
	if snippet != "" {
		region.Snippet = &sarifSnippet{Text: snippet}
	}

	return sarifResult{
		RuleID:  f.RuleID,
		Level:   severityToLevel(f.Severity),
		Message: sarifMessage{Text: f.Message},
		Locations: []sarifLocation{{
			PhysicalLocation: sarifPhysicalLocation{
				ArtifactLocation: sarifArtifact{URI: f.FilePath},
				Region:           region,
			},
		}},
		Properties:          sarifProperties{MetricGuard: mg},
		PartialFingerprints: map[string]string{sarifOccurrenceKeyName: f.OccurrenceKey},
	}
}

func severityToLevel(severity string) string {
	switch strings.ToLower(strings.TrimSpace(severity)) {
	case "critical", "high":
		return "error"
	case "medium":
		return "note"
	case "low", "info":
		return "none"
	default:
		return "warning"
	}
}

// Parse extracts findings from raw SARIF JSON and inserts them into the DB.
// Transaction-fatal failures roll back all extracted rows. Individual malformed
// results are skipped, counted, and make the committed report needs_attention.
//
// branch is the upload's branch; it selects which baseline applies (the
// branch's own, else the default branch's — never another branch's).
func (p *SARIFParser) Parse(ctx context.Context, reportID, orgID, repository, branch string, rawReport []byte) (*ParseResult, error) {
	report, err := decodeReport(rawReport)
	if err != nil {
		return nil, err
	}
	aliasRefusals := refuseGoPeerAliasCollisions(report.Runs)
	for _, diagnostic := range aliasRefusals {
		p.log.Warn("identity predecessor alias withheld", "diagnostic", diagnostic)
	}

	tx, err := p.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("beginning transaction: %w", err)
	}
	defer tx.Rollback(ctx)

	result := &ParseResult{IdentityAliasRefusals: aliasRefusals}

	// Load the baseline that applies to this upload's branch (if any).
	baseline, lookupOK := p.loadBaseline(ctx, orgID, repository, branch)
	if baseline != nil {
		result.BaselineBranch = baseline.branch
		result.BaselineSource = baseline.source
		result.BaselineMatching = baseline.matching()
		result.BaselineOccurrenceKeysStale = baseline.occurrenceKeysStale
	} else if lookupOK {
		// A clean miss. Say which branches DO have a baseline: the lookup
		// never borrows another branch's row, so a repository whose baseline
		// lives under e.g. master gets none on feature or branch-less uploads.
		stored, total, err := p.listBaselineBranches(ctx, orgID, repository)
		if err != nil {
			p.log.Warn("baseline branch listing failed", "org_id", orgID, "repository", repository, "error", err)
		} else {
			result.BaselineMissed = true
			result.BaselineLookupBranch, _ = baselineBranchCandidates(branch)
			result.BaselineBranchesStored = stored
			result.BaselineBranchesStoredTotal = total
		}
	}

	for _, run := range report.Runs {
		engineName := run.Tool.Driver.Name
		engineVersion := run.Tool.Driver.Version

		// D2.5: extract run-level engine provenance as the fallback for results
		// that omit their own commit (run-level is where the CLI now stamps it).
		runEngineCommit := ""
		runEngineVersion := ""
		if run.Properties != nil {
			var rp sarifRunProperties
			if json.Unmarshal(run.Properties, &rp) == nil && rp.MetricGuard != nil {
				runEngineCommit = rp.MetricGuard.EngineCommit
				runEngineVersion = rp.MetricGuard.EngineVersion
			}
			// Parse run-level properties (policy results)
			p.parseRunProperties(ctx, tx, reportID, orgID, run.Properties, result)
		}

		for _, r := range run.Results {
			finding, err := p.resultToFinding(r, reportID, orgID, repository, engineName, engineVersion, runEngineCommit, runEngineVersion, baseline)
			if err != nil {
				result.SkippedResults++
				p.log.Warn("skipping malformed result", "rule_id", r.RuleID, "error", err)
				continue
			}

			if err := p.insertFinding(ctx, tx, finding); err != nil {
				return nil, fmt.Errorf("inserting finding %s: %w", finding.RuleID, err)
			}
			result.FindingsInserted++
			result.TotalCost += finding.EstimatedMonthlyCost
			if finding.CostWithheld == nil {
				result.CostUnknownCount++
			} else if *finding.CostWithheld {
				result.CostWithheldCount++
			}

			switch finding.Severity {
			case "critical":
				result.CriticalCount++
			case "high":
				result.HighCount++
			case "medium":
				result.MediumCount++
			case "low":
				result.LowCount++
			case "info":
				result.InfoCount++
			}

			if finding.Status == "suppressed" {
				result.Suppressed++
			}
			switch finding.BaselineMatch {
			case BaselineMatchingOccurrence:
				result.BaselineSuppressed++
			case BaselineMatchingLegacyFingerprint:
				result.BaselineSuppressed++
				result.BaselineLegacyFingerprintMatches++
			}
			if finding.BaselineUnkeyed {
				result.BaselineRowsWithoutOccurrenceKey++
			}

			// Auto-upsert team from owner
			if finding.Owner != "" {
				if err := p.upsertTeam(ctx, tx, orgID, finding.Owner); err != nil {
					p.log.Warn("failed to upsert team", "owner", finding.Owner, "error", err)
				} else {
					result.TeamsUpserted++
				}
			}
		}
	}

	result.ParseState = model.ReportParseStateNeedsAttention
	if result.SkippedResults == 0 && result.FindingsInserted > 0 {
		result.ParseState = model.ReportParseStateFindings
	} else if result.SkippedResults == 0 {
		result.ParseState = model.ReportParseStateClean
	}
	stateTag, err := tx.Exec(ctx,
		`UPDATE sarif_reports
		 SET parse_state = $1
		 WHERE id = $2 AND org_id = $3`,
		result.ParseState, reportID, orgID,
	)
	if err != nil {
		return nil, fmt.Errorf("updating report parse state: %w", err)
	}
	if stateTag.RowsAffected() != 1 {
		return nil, fmt.Errorf("updating report parse state: report not found")
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("committing transaction: %w", err)
	}

	p.log.Info("SARIF parsed",
		"report_id", reportID,
		"findings", result.FindingsInserted,
		"skipped_results", result.SkippedResults,
		"suppressed", result.Suppressed,
		"teams", result.TeamsUpserted,
		"baseline_branch", result.BaselineBranch,
		"baseline_source", result.BaselineSource,
		"baseline_matching", result.BaselineMatching,
		"baseline_suppressed", result.BaselineSuppressed,
		"baseline_legacy_fingerprint_matches", result.BaselineLegacyFingerprintMatches,
		"baseline_occurrence_keys_stale", result.BaselineOccurrenceKeysStale,
		"baseline_rows_without_occurrence_key", result.BaselineRowsWithoutOccurrenceKey,
		"baseline_missed", result.BaselineMissed,
	)

	return result, nil
}

// levelToSeverity maps SARIF levels to MetricGuard severity values.
func levelToSeverity(level string) string {
	switch strings.ToLower(level) {
	case "error":
		return "critical"
	case "warning":
		return "high"
	case "note":
		return "medium"
	case "none":
		return "low"
	default:
		return "medium"
	}
}

func (p *SARIFParser) resultToFinding(r sarifResult, reportID, orgID, repository, engineName, engineVersion, runEngineCommit, runEngineVersion string, baseline *baselineSet) (*findingRow, error) {
	if strings.TrimSpace(r.RuleID) == "" {
		return nil, errors.New("result rule_id is required")
	}
	f := &findingRow{
		ID:            uuid.New().String(),
		ReportID:      reportID,
		OrgID:         orgID,
		RuleID:        r.RuleID,
		Severity:      levelToSeverity(r.Level),
		Message:       r.Message.Text,
		Repository:    repository,
		EngineName:    engineName,
		EngineVersion: engineVersion,
		// D2.5: run-level provenance fallback; result-level overrides below.
		// tool.driver.version is authoritative for the version, so only fall
		// back to the run-level engine_version when the driver omitted it.
		EngineCommit: runEngineCommit,
		Status:       "open",
		TaintPath:    json.RawMessage("[]"),
		Evidence:     json.RawMessage("{}"),
		CreatedAt:    time.Now().UTC(),
	}
	if f.EngineVersion == "" {
		f.EngineVersion = runEngineVersion
	}
	var priorBaselineFingerprints []string

	// Per-occurrence identity (SARIF partialFingerprints). Absent for native
	// JSON uploads and for SARIF producers that do not stamp it.
	f.OccurrenceKey = r.PartialFingerprints[sarifOccurrenceKeyName]

	// Location
	if len(r.Locations) > 0 {
		loc := r.Locations[0].PhysicalLocation
		f.FilePath = loc.ArtifactLocation.URI
		f.StartLine = loc.Region.StartLine
		f.EndLine = loc.Region.EndLine
		if f.EndLine == 0 && f.StartLine > 0 {
			f.EndLine = f.StartLine
		}
		if loc.Region.Snippet != nil {
			f.CodeSnippet = loc.Region.Snippet.Text
		}
	}

	// MetricGuard-specific properties
	if mg := r.Properties.MetricGuard; mg != nil {
		f.Confidence = mg.Confidence
		if mg.EconomicImpact != nil {
			// The economic-impact block itself is the producer's statement of
			// cost availability. No block means an older/unstated contract and
			// remains SQL NULL; a present block always states true or false.
			costWithheld := mg.EconomicImpact.EstimatedMonthlyCost == nil
			f.CostWithheld = &costWithheld
			// A nil cost means the producer WITHHELD the estimate. The
			// findings.estimated_monthly_cost column is NOT NULL DEFAULT 0,
			// so the numeric field still stores 0 — but CostWithheld records
			// WHY it is 0 so the row is no longer ambiguous. Without this
			// flag a withheld estimate and a genuine $0 are the same row.
			if mg.EconomicImpact.EstimatedMonthlyCost != nil {
				f.EstimatedMonthlyCost = *mg.EconomicImpact.EstimatedMonthlyCost
			} else {
				f.EstimatedMonthlyCost = 0
			}
			// nil = withheld/absent, persisted as SQL NULL; a present 0
			// is a genuine zero and no longer triggers the fallback (the
			// old ``== 0`` sentinel conflated the two states).
			f.MetricCardinality = mg.EconomicImpact.MetricCardinality
			f.AssumedCardinality = mg.EconomicImpact.AssumedCardinality
			if f.AssumedCardinality == nil {
				f.AssumedCardinality = f.MetricCardinality
			}
			f.ImpactCardinalityArchetype = mg.EconomicImpact.CardinalityArchetype
			f.ImpactAssumptionSource = mg.EconomicImpact.AssumptionSource
			f.ImpactCardinalitySource = mg.EconomicImpact.CardinalitySource
			f.ImpactPlatform = mg.EconomicImpact.Platform
			if mg.EconomicImpact.UnitPriceUSD != nil {
				f.ImpactUnitPriceUSD = *mg.EconomicImpact.UnitPriceUSD
			}
			f.ImpactPricingSource = mg.EconomicImpact.PricingSource
			f.ImpactPricingModel = mg.EconomicImpact.PricingModel
			f.ImpactRiskDescription = mg.EconomicImpact.RiskDescription
		}
		f.DFATrace = mg.DFATrace
		if mg.Remediation != nil {
			f.CodeBefore = string(mg.Remediation.CodeBefore)
			f.CodeAfter = string(mg.Remediation.CodeAfter)
			f.RemediationHint = string(mg.Remediation.Description)
			// R934-FOLLOWUP Phase 7 §E A4: pass the engine's safety
			// verdict through to findingRow. Persisted to the DB in
			// a follow-up migration (see findingRow.CodeAfterSafe).
			f.CodeAfterSafe = bool(mg.Remediation.CodeAfterSafe)
			// R934-FOLLOWUP Phase 7 §D A3: pass the report status
			// (e.g. ``unsafe_remediation_cleared``) through to
			// findingRow.
			f.ReportStatus = string(mg.Remediation.ReportStatus)
		}
		// Top-level hint takes precedence if present
		if mg.RemediationHint != "" {
			f.RemediationHint = mg.RemediationHint
		}
		f.Fingerprint = mg.Fingerprint
		priorBaselineFingerprints = validGoEmissionSlotPriorAliases(
			r.RuleID, mg.Fingerprint, mg.BaselineFingerprintPrevious,
			mg.BaselineFingerprintsPrevious, mg.FingerprintMigrationKind,
		)
		f.Owner = mg.Owner
		f.MetricName = mg.MetricName
		// Accept both `label_name` (Sprint 38+ engine) and
		// `label_or_tag_name` (current engine) — prefer the new name
		// when both are present.
		if mg.LabelName != "" {
			f.LabelName = mg.LabelName
		} else {
			f.LabelName = mg.LabelOrTagName
		}
		f.ScanTier = mg.ScanTier
		f.Category = mg.Category
		// G4-11 / D2.5: result-level scanner commit overrides the run-level
		// fallback when present (empty for older CLI builds).
		if mg.EngineCommit != "" {
			f.EngineCommit = mg.EngineCommit
		}
		if mg.EngineVersion != "" {
			f.EngineVersion = mg.EngineVersion
		}

		// D2.2: prefer the canonical CLI severity over the lossy SARIF-level
		// collapse (error -> critical|high). Only when present and valid.
		if mg.Severity != "" && validSeverities[strings.ToLower(mg.Severity)] {
			f.Severity = strings.ToLower(mg.Severity)
		}

		// D2.4: Sprint-12 structured evidence — persisted so the dashboard can
		// show provenance. Never fabricated: empty engine values stay empty.
		f.SSASink = mg.SSASink
		f.MatchedGate = mg.MatchedGate
		f.APIHint = mg.APIHint
		f.CardinalityClass = mg.CardinalityClass
		f.EngineConfidence = mg.EngineConfidence
		f.WhyRisky = mg.WhyRisky
		f.Classification = mg.Classification
		// Evidence schema v3. Validated against the closed set so a
		// malformed producer value is dropped rather than rejected by the
		// column CHECK (which would fail the whole upload for one bad row).
		if validProofDepths[mg.ProofDepth] {
			f.ProofDepth = mg.ProofDepth
		}
		// rank=49: persist fix_effort so /overview can rank Quick Wins.
		f.FixEffort = mg.FixEffort
		if len(mg.TaintPath) > 0 {
			f.TaintPath = mg.TaintPath
		}
		if len(mg.Evidence) > 0 {
			f.Evidence = mg.Evidence
		}

		// Wave-2 LCFL — copy the live cardinality bag into the
		// findingRow so insertFinding can persist it under the
		// migration-023 columns. Absent properties.metricguard.lcfl
		// leaves all four fields zero/empty → NULL in DB.
		if mg.LCFL != nil {
			f.LCFLStatus = mg.LCFL.Status
			f.ObservedWindow = mg.LCFL.Window
			f.ObservedProvider = mg.LCFL.Provider
			f.ObservedCardinality = mg.LCFL.Cardinality
		}

		// Override engine if specified
		if mg.Engine != "" {
			f.EngineName = mg.Engine
		}

		// D2.3: prefer the explicit final `status` the exporter now emits; it is
		// derived from the final classification, not the fp-candidate heuristic.
		// Fall back to the `is_suppressed` boolean (which itself now means final
		// suppression) only when no explicit status was sent (older CLI builds).
		if mg.Status == "suppressed" {
			f.Status = "suppressed"
			f.SuppressionReason = mg.SuppressionReason
		} else if mg.Status == "" && mg.IsSuppressed {
			f.Status = "suppressed"
			f.SuppressionReason = mg.SuppressionReason
		}
	}

	// Baseline suppression. Only an actionable (not already suppressed) row
	// is matched; see baselineSet.match for the contract.
	if f.Status != "suppressed" {
		matching, reason, ok := baseline.match(f.Fingerprint, f.OccurrenceKey)
		for _, previous := range priorBaselineFingerprints {
			if ok {
				break
			}
			// Peer aliases never add fingerprint-only suppression authority.
			if r.Properties.MetricGuard != nil &&
				r.Properties.MetricGuard.FingerprintMigrationKind == "go_peer_tuple_v1" &&
				baseline.matching() != BaselineMatchingOccurrence {
				break
			}
			matching, reason, ok = baseline.match(previous, f.OccurrenceKey)
		}
		if ok {
			f.Status = "suppressed"
			f.SuppressionReason = reason
			f.BaselineMatch = matching
		} else if f.OccurrenceKey == "" && baseline.matching() == BaselineMatchingOccurrence {
			f.BaselineUnkeyed = true
		}
	}

	return f, nil
}

func isSemanticFingerprint(value string) bool {
	if len(value) != 16 {
		return false
	}
	for _, r := range value {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}

func validGoEmissionSlotPriorAliases(ruleID, current, singular string, plural []string,
	kind string) []string {
	validKind := kind == "go_emission_slot_v1" && strings.HasPrefix(ruleID, "MG-GO-SSA-") ||
		kind == "go_peer_tuple_v1" && strings.HasPrefix(ruleID, "MG-GO-")
	if !validKind || !isSemanticFingerprint(current) {
		return nil
	}
	if len(plural) == 0 {
		plural = []string{singular}
	}
	if len(plural) > 4 || plural[0] != singular {
		return nil
	}
	seen := map[string]bool{current: true}
	for _, prior := range plural {
		if !isSemanticFingerprint(prior) || seen[prior] {
			return nil
		}
		seen[prior] = true
	}
	return plural
}

// Withhold shared mixed-verdict aliases before baseline consumption. Every
// successor result is retained, and same-verdict occurrences remain distinct.
func refuseGoPeerAliasCollisions(runs []sarifRun) []string {
	type claim struct {
		props   *metricGuardProps
		verdict string
	}
	groups := map[string][]claim{}
	affected := map[string]bool{}
	diagnostics := []string{}
	for _, run := range runs {
		for _, r := range run.Results {
			mg := r.Properties.MetricGuard
			if mg == nil {
				continue
			}
			keys := []string{mg.Fingerprint}
			aliases := validGoEmissionSlotPriorAliases(r.RuleID, mg.Fingerprint,
				mg.BaselineFingerprintPrevious, mg.BaselineFingerprintsPrevious,
				mg.FingerprintMigrationKind)
			if mg.FingerprintMigrationKind == "go_peer_tuple_v1" {
				if len(aliases) > 0 && r.PartialFingerprints[sarifOccurrenceKeyName] == "" {
					diagnostics = append(diagnostics, "Go peer aliases withheld: occurrence continuity unavailable")
					mg.BaselineFingerprintPrevious = ""
					mg.BaselineFingerprintsPrevious = nil
					aliases = nil
				}
				for _, key := range append(keys, aliases...) {
					affected[key] = true
				}
			}
			keys = append(keys, aliases...)
			for _, key := range keys {
				groups[key] = append(groups[key], claim{mg,
					strings.ToLower(strings.TrimSpace(mg.Classification))})
			}
		}
	}
	keys := make([]string, 0, len(affected))
	for key := range affected {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		claims := groups[key]
		verdicts := map[string]bool{}
		for _, c := range claims {
			verdicts[c.verdict] = true
		}
		if len(verdicts) <= 1 && !verdicts[""] {
			continue
		}
		diagnostics = append(diagnostics, fmt.Sprintf("Go peer mixed-verdict alias %s withheld", key))
		for _, c := range claims {
			mg := c.props
			kept := []string{}
			for _, prior := range mg.BaselineFingerprintsPrevious {
				if prior != key {
					kept = append(kept, prior)
				}
			}
			mg.BaselineFingerprintsPrevious = kept
			if mg.BaselineFingerprintPrevious == key {
				mg.BaselineFingerprintPrevious = ""
				if len(kept) > 0 {
					mg.BaselineFingerprintPrevious = kept[0]
				}
			}
		}
	}
	return diagnostics
}

// findingRow holds all DB columns for a findings INSERT.
type findingRow struct {
	ID            string
	ReportID      string
	OrgID         string
	RuleID        string
	Severity      string
	Message       string
	Repository    string
	FilePath      string
	StartLine     int
	EndLine       int
	Confidence    float64
	EngineName    string
	EngineVersion string
	EngineCommit  string
	DFATrace      json.RawMessage
	CodeBefore    string
	CodeAfter     string
	CodeSnippet   string
	// R934-FOLLOWUP Phase 7 §E A4 (REP-002): engine safety-gate
	// verdict on CodeAfter. Mirrors RemediationSuggestion.code_after_safe.
	// Persisted to the findings table by a follow-up migration; the
	// current INSERT below does not yet write this column (the field
	// is plumbed end-to-end so the migration can land without
	// re-touching the parser).
	CodeAfterSafe bool
	// R934-FOLLOWUP Phase 7 §D A3 (REP-001): sidecar status from
	// Step 5a.9 unsafe-remediation clear. Mirrors
	// RemediationSuggestion.report_status. Persisted by a follow-up
	// migration; the current INSERT below does not yet write the
	// column.
	ReportStatus         string
	RemediationHint      string
	EstimatedMonthlyCost float64
	// CostWithheld is tri-state: true means withheld, false means explicitly
	// priced (including zero), and nil means the producer did not state an
	// economic-impact contract. Persisted to the nullable migration-047 column.
	CostWithheld *bool
	// Series/cardinality are pointers: nil = the producer withheld or never
	// stated the estimate, persisted as SQL NULL (metric_cardinality made
	// nullable by migration 049; assumed_cardinality nullable since 038).
	// A non-nil 0 is a genuine measured zero.
	MetricCardinality          *int64
	AssumedCardinality         *int64
	ImpactCardinalityArchetype string
	ImpactAssumptionSource     string
	ImpactCardinalitySource    string
	ImpactPlatform             string
	ImpactUnitPriceUSD         float64
	ImpactPricingSource        string
	ImpactPricingModel         string
	ImpactRiskDescription      string
	Status                     string
	Fingerprint                string
	Owner                      string
	SuppressionReason          string
	LabelName                  string
	MetricName                 string
	ScanTier                   string
	Category                   string
	// D2.3/D2.4: classification + Sprint-12 structured evidence.
	Classification   string
	SSASink          string
	MatchedGate      string
	APIHint          string
	CardinalityClass string
	EngineConfidence string
	WhyRisky         string
	TaintPath        json.RawMessage
	Evidence         json.RawMessage
	// Evidence schema v3 proof depth. Empty means the payload did not carry
	// one (v2 or older) → NULL in the migration-046 column.
	ProofDepth string
	// Wave-2 LCFL sidecars. Nil pointers / empty strings persist as
	// NULL in the migration-023 columns (lcfl_status CHECK allows NULL).
	ObservedCardinality *int64
	ObservedWindow      string
	ObservedProvider    string
	LCFLStatus          string
	// rank=49: scanner-emitted Quick Wins ROI bucket ("low"|"medium"|"high").
	// Empty means "scanner did not declare one" — the dashboard treats
	// absent / unknown values as "medium" when ranking.
	FixEffort string
	// OccurrenceKey is SARIF partialFingerprints.primaryLocationLineHash —
	// the per-sink identity baselines match on. Empty persists as NULL
	// (findings.occurrence_key, migration 051).
	OccurrenceKey string
	// BaselineMatch records which baseline contract suppressed this row
	// ("" when none). Not persisted; Parse counts it into ParseResult.
	BaselineMatch string
	// BaselineUnkeyed: an occurrence baseline applied and this actionable row
	// carried no occurrence key, so it could not be matched. Not persisted.
	BaselineUnkeyed bool
	CreatedAt       time.Time
}

func (p *SARIFParser) insertFinding(ctx context.Context, tx pgx.Tx, f *findingRow) error {
	// Wave-2 LCFL — coerce empty strings to NULL so the lcfl_status
	// CHECK constraint accepts the row. The CHECK allows NULL or one of
	// the 10-member LcflStatus enum; an empty string would violate it.
	//
	// The enum grew from 5 to 10 members in the 2026-07-30 LCFL safety
	// lane (OBSERVED_GRAY_ZONE, NO_DATA, METRIC_NAME_UNRESOLVED,
	// PROVIDER_AUTH_FAILED, PROVIDER_ERROR). There is deliberately NO
	// allowlist here — the database is the single authority on the valid
	// set, so migration 048 widened the CHECK rather than this parser
	// duplicating the enum. Note the blast radius if the two ever drift:
	// insertFinding's error propagates out of Parse(), which aborts the
	// one enclosing transaction, so a single unrecognised status rejects
	// the ENTIRE report rather than skipping that row.
	var lcflStatus, observedWindow, observedProvider any
	if f.LCFLStatus != "" {
		lcflStatus = f.LCFLStatus
	}
	if f.ObservedWindow != "" {
		observedWindow = f.ObservedWindow
	}
	if f.ObservedProvider != "" {
		observedProvider = f.ObservedProvider
	}
	// Evidence schema v3 — same empty-string-to-NULL coercion as lcfl_status
	// above: the migration-046 CHECK admits NULL or a member value, never "".
	var proofDepth any
	if f.ProofDepth != "" {
		proofDepth = f.ProofDepth
	}
	// Migration 051: NULL means "the upload carried no occurrence key".
	var occurrenceKey any
	if f.OccurrenceKey != "" {
		occurrenceKey = f.OccurrenceKey
	}
	var impactArchetype, impactAssumptionSource, impactCardinalitySource any
	var impactPlatform, impactPricingSource, impactPricingModel, impactRiskDescription any
	var impactUnitPrice any
	if f.ImpactCardinalityArchetype != "" {
		impactArchetype = f.ImpactCardinalityArchetype
	}
	if f.ImpactAssumptionSource != "" {
		impactAssumptionSource = f.ImpactAssumptionSource
	}
	if f.ImpactCardinalitySource != "" {
		impactCardinalitySource = f.ImpactCardinalitySource
	}
	if f.ImpactPlatform != "" {
		impactPlatform = f.ImpactPlatform
	}
	if f.ImpactPricingSource != "" {
		impactPricingSource = f.ImpactPricingSource
	}
	if f.ImpactPricingModel != "" {
		impactPricingModel = f.ImpactPricingModel
	}
	if f.ImpactRiskDescription != "" {
		impactRiskDescription = f.ImpactRiskDescription
	}
	if f.ImpactUnitPriceUSD > 0 {
		impactUnitPrice = f.ImpactUnitPriceUSD
	}

	_, err := tx.Exec(ctx, `
		INSERT INTO findings (
			id, report_id, org_id, rule_id, severity, message, repository, file_path,
			start_line, end_line, confidence, engine_name, engine_version, dfa_trace,
			code_before, code_after, code_snippet, remediation_hint,
			estimated_monthly_cost, metric_cardinality, status,
			fingerprint, owner, suppression_reason, label_name, metric_name, scan_tier, category,
			engine_commit,
			classification, ssa_sink, matched_gate, api_hint, cardinality_class,
			engine_confidence, why_risky, taint_path, evidence,
			assumed_cardinality, impact_cardinality_archetype, impact_assumption_source,
			impact_cardinality_source, impact_platform, impact_unit_price_usd,
			impact_pricing_source, impact_pricing_model, impact_risk_description,
			observed_cardinality, observed_window, observed_provider, lcfl_status,
			fix_effort,
			proof_depth,
			cost_withheld,
			created_at,
			occurrence_key
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8,
			$9, $10, $11, $12, $13, $14,
			$15, $16, $17, $18,
			$19, $20, $21,
			$22, $23, $24, $25, $26, $27, $28,
			$29,
			$30, $31, $32, $33, $34,
			$35, $36, $37, $38,
			$39, $40, $41,
			$42, $43, $44,
			$45, $46, $47,
			$48, $49, $50, $51,
			$52,
			$53,
			$54,
			$55,
			$56
		)`,
		f.ID, f.ReportID, f.OrgID, f.RuleID, f.Severity, f.Message, f.Repository, f.FilePath,
		f.StartLine, f.EndLine, f.Confidence, f.EngineName, f.EngineVersion, f.DFATrace,
		f.CodeBefore, f.CodeAfter, f.CodeSnippet, f.RemediationHint,
		f.EstimatedMonthlyCost, f.MetricCardinality, f.Status,
		f.Fingerprint, f.Owner, f.SuppressionReason, f.LabelName, f.MetricName, f.ScanTier, f.Category,
		f.EngineCommit,
		f.Classification, f.SSASink, f.MatchedGate, f.APIHint, f.CardinalityClass,
		f.EngineConfidence, f.WhyRisky, f.TaintPath, f.Evidence,
		f.AssumedCardinality, impactArchetype, impactAssumptionSource,
		impactCardinalitySource, impactPlatform, impactUnitPrice,
		impactPricingSource, impactPricingModel, impactRiskDescription,
		f.ObservedCardinality, observedWindow, observedProvider, lcflStatus,
		f.FixEffort,
		proofDepth,
		f.CostWithheld,
		f.CreatedAt,
		occurrenceKey,
	)
	return err
}

func (p *SARIFParser) upsertTeam(ctx context.Context, tx pgx.Tx, orgID, owner string) error {
	// Generate a display name by removing the @ prefix and capitalizing words
	displayName := strings.TrimPrefix(owner, "@")
	displayName = strings.ReplaceAll(displayName, "-", " ")
	words := strings.Fields(displayName)
	for i, w := range words {
		if len(w) > 0 {
			words[i] = strings.ToUpper(w[:1]) + w[1:]
		}
	}
	displayName = strings.Join(words, " ")

	_, err := tx.Exec(ctx, `
		INSERT INTO teams (org_id, name, display_name)
		VALUES ($1, $2, $3)
		ON CONFLICT (org_id, name) DO NOTHING`,
		orgID, owner, displayName,
	)
	return err
}

// baselineOccurrence is one baselined sink: (fingerprint, occurrence key).
type baselineOccurrence struct {
	fingerprint   string
	occurrenceKey string
}

// baselineSet is the baseline applied to one upload.
type baselineSet struct {
	branch string // branch the baseline row is stored under
	source string // BaselineSourceUploadBranch | BaselineSourceDefaultBranch
	// occurrences is nil for a legacy fingerprint-only baseline. When non-nil
	// it maps each baselined (fingerprint, occurrence key) pair to the number
	// of matches it still has left (1 per stored pair; consumed on a match).
	occurrences map[baselineOccurrence]int
	// fingerprints is the legacy membership set; consulted ONLY when
	// occurrences is nil.
	fingerprints map[string]bool
	// occurrenceKeysStale: the row carried occurrence keys that are not
	// current (OccurrenceKeysCurrent), so it was built as a legacy baseline.
	occurrenceKeysStale bool
}

// newBaselineSet builds the in-memory baseline for one stored row.
// occurrences == nil marks a legacy fingerprint-only baseline; a non-nil
// slice (the stored occurrence_keys column) makes the occurrence pairs the
// only suppression authority. Pairs with an empty member are dropped: they
// cannot name a sink.
func newBaselineSet(branch, source string, fingerprints []string, occurrences []model.BaselineOccurrence) *baselineSet {
	b := &baselineSet{branch: branch, source: source}
	if occurrences != nil {
		b.occurrences = make(map[baselineOccurrence]int, len(occurrences))
		for _, o := range occurrences {
			if o.Fingerprint == "" || o.OccurrenceKey == "" {
				continue
			}
			b.occurrences[baselineOccurrence{o.Fingerprint, o.OccurrenceKey}] = 1
		}
		return b
	}
	b.fingerprints = make(map[string]bool, len(fingerprints))
	for _, fp := range fingerprints {
		if fp != "" {
			b.fingerprints[fp] = true
		}
	}
	return b
}

func (b *baselineSet) matching() string {
	if b == nil {
		return ""
	}
	if b.occurrences != nil {
		return BaselineMatchingOccurrence
	}
	return BaselineMatchingLegacyFingerprint
}

// match reports whether a finding with this fingerprint and occurrence key is
// suppressed by the baseline, returning the matching contract and the
// suppression reason. A nil baseline matches nothing.
//
// Occurrence baseline: suppress ONLY on exact (fingerprint, occurrence key)
// membership, consuming the pair so one baselined occurrence suppresses one
// current row. There is no fingerprint or count fallback: a sink that shares
// the fingerprint but was never baselined stays active, and so does a row
// whose upload carried no occurrence key. This mirrors the CLI's v4 baseline
// (metricguard/cli.py _apply_baseline: exact occurrence-key membership inside
// the fingerprint's bucket, `slot.discard(key)` on a match).
//
// Legacy baseline (no occurrence keys stored): fingerprint membership, as
// before, but disclosed — the reason names the legacy contract because the
// match cannot tell the baselined sink from any other sink of the same
// rule/metric/label.
func (b *baselineSet) match(fingerprint, occurrenceKey string) (string, string, bool) {
	if b == nil || fingerprint == "" {
		return "", "", false
	}
	if b.occurrences != nil {
		if occurrenceKey == "" {
			return "", "", false
		}
		pair := baselineOccurrence{fingerprint, occurrenceKey}
		if b.occurrences[pair] <= 0 {
			return "", "", false
		}
		b.occurrences[pair]--
		return BaselineMatchingOccurrence, baselineReasonOccurrence, true
	}
	if b.fingerprints[fingerprint] {
		return BaselineMatchingLegacyFingerprint, baselineReasonLegacyFingerprint, true
	}
	return "", "", false
}

// baselineBranchCandidates returns the branch whose baseline an upload uses
// first (its own; the default branch when it names none) and the fallback
// (the default branch). Baselines are UNIQUE (org_id, repository, branch)
// (migrations/015_baselines_unique.sql), so each candidate names at most one
// row; any other branch's baseline is never applied.
func baselineBranchCandidates(uploadBranch string) (string, string) {
	primary := strings.TrimSpace(uploadBranch)
	if primary == "" {
		primary = model.DefaultBaselineBranch
	}
	return primary, model.DefaultBaselineBranch
}

// OccurrenceKeysCurrent reports whether a baseline row's stored occurrence
// keys belong to its LATEST upload. The occurrence-aware writer
// (handler.BaselineHandler.Upload) sets occurrence_keys_created_at and
// created_at from one NOW() in one statement; a writer that predates
// migration 051 (an old pod mid rolling deploy, or a rolled-back image)
// upserts fingerprints and created_at only, leaving keys from an earlier
// upload behind. Honouring those keys would suppress sinks the latest upload
// dropped and ignore the fingerprints it added, so they count only while the
// two timestamps are equal. The single rule for every reader of the column.
func OccurrenceKeysCurrent(occurrenceKeys []byte, occurrenceKeysCreatedAt *time.Time, createdAt time.Time) bool {
	return occurrenceKeys != nil && occurrenceKeysCreatedAt != nil && occurrenceKeysCreatedAt.Equal(createdAt)
}

// loadBaseline returns the baseline that applies to an upload on branch, or
// nil when none does: the upload branch's own baseline, else the default
// branch's (reported as BaselineSourceDefaultBranch) — never the newest row
// of an arbitrary branch. lookupOK is false when the lookup itself failed
// (nothing may then be claimed about which baselines exist).
func (p *SARIFParser) loadBaseline(ctx context.Context, orgID, repository, branch string) (*baselineSet, bool) {
	primary, fallback := baselineBranchCandidates(branch)
	var (
		storedBranch   string
		fps            []string
		rawOccurrences []byte
		occCreatedAt   *time.Time
		createdAt      time.Time
	)
	err := p.db.QueryRow(ctx, `
		SELECT branch, fingerprints, occurrence_keys, occurrence_keys_created_at, created_at
		FROM baselines
		WHERE org_id = $1 AND repository = $2 AND branch IN ($3, $4)
		ORDER BY (branch = $3) DESC
		LIMIT 1`,
		orgID, repository, primary, fallback,
	).Scan(&storedBranch, &fps, &rawOccurrences, &occCreatedAt, &createdAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, true
		}
		// Not "no baseline": the upload proceeds unsuppressed (fails toward
		// reporting), but the cause must be visible.
		p.log.Warn("baseline lookup failed; no baseline applied",
			"org_id", orgID, "repository", repository, "branch", primary, "error", err)
		return nil, false
	}

	source := BaselineSourceUploadBranch
	if storedBranch != strings.TrimSpace(branch) {
		source = BaselineSourceDefaultBranch
	}

	if rawOccurrences != nil && !OccurrenceKeysCurrent(rawOccurrences, occCreatedAt, createdAt) {
		p.log.Warn("baseline occurrence_keys predate its latest upload; matched as a legacy fingerprint baseline",
			"org_id", orgID, "repository", repository, "branch", storedBranch)
		b := newBaselineSet(storedBranch, source, fps, nil)
		b.occurrenceKeysStale = true
		return b, true
	}

	var occurrences []model.BaselineOccurrence
	if rawOccurrences != nil {
		occurrences = []model.BaselineOccurrence{}
		if err := json.Unmarshal(rawOccurrences, &occurrences); err != nil {
			// A corrupt occurrence column must not silently widen matching to
			// the legacy fingerprint contract: apply no baseline and say so.
			p.log.Warn("baseline occurrence_keys unreadable; no baseline applied",
				"org_id", orgID, "repository", repository, "branch", storedBranch, "error", err)
			return nil, false
		}
	}
	return newBaselineSet(storedBranch, source, fps, occurrences), true
}

// baselineBranchesListed caps how many stored baseline branches the
// no-baseline disclosure names.
const baselineBranchesListed = 10

// listBaselineBranches returns the sorted branches of this repository that
// have a baseline (at most baselineBranchesListed) and their total count.
func (p *SARIFParser) listBaselineBranches(ctx context.Context, orgID, repository string) ([]string, int, error) {
	var (
		branches []string
		total    int
	)
	err := p.db.QueryRow(ctx, `
		SELECT COALESCE((array_agg(branch ORDER BY branch))[1:$3], '{}'::text[]), COUNT(*)
		FROM baselines
		WHERE org_id = $1 AND repository = $2`,
		orgID, repository, baselineBranchesListed,
	).Scan(&branches, &total)
	if err != nil {
		return nil, 0, err
	}
	return branches, total, nil
}

func (p *SARIFParser) parseRunProperties(ctx context.Context, tx pgx.Tx, reportID, orgID string, raw json.RawMessage, result *ParseResult) {
	var props sarifRunProperties
	if err := json.Unmarshal(raw, &props); err != nil {
		return
	}

	if props.MetricGuard == nil || props.MetricGuard.PolicyResult == nil {
		return
	}

	pr := props.MetricGuard.PolicyResult
	passed := pr.Passed
	result.PolicyPassed = &passed

	violationsJSON, err := json.Marshal(pr.Violations)
	if err != nil {
		violationsJSON = []byte("[]")
	}

	// policy_hash omitted from the column list — it defaults to '' in the
	// schema. The SARIF parser no longer asserts policy-file provenance it
	// cannot compute (see policyResultProps).
	_, err = tx.Exec(ctx, `
		INSERT INTO policy_results (report_id, org_id, passed, violations)
		VALUES ($1, $2, $3, $4)`,
		reportID, orgID, pr.Passed, violationsJSON,
	)
	if err != nil {
		p.log.Warn("failed to store policy result", "error", err)
	}
}
