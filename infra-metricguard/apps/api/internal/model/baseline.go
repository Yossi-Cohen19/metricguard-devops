package model

import "time"

// DefaultBaselineBranch is the branch a baseline is stored under when the
// uploader names none, and the branch whose baseline an upload falls back to
// when its own branch has no baseline. The SaaS keeps no per-repository
// default-branch metadata, so this constant is the single definition of
// "the default branch" for both the write path (BaselineHandler.Upload) and
// the read path (SARIFParser.loadBaseline).
const DefaultBaselineBranch = "main"

// BaselineOccurrence names ONE baselined sink: the line-agnostic semantic
// fingerprint (SARIF properties.metricguard.fingerprint) plus the per-sink
// occurrence key (SARIF partialFingerprints.primaryLocationLineHash). The
// pair mirrors one entry of the CLI's v4 baseline file (`occurrence_keys`
// under a `fingerprint`), so a baseline built from these suppresses exactly
// the sinks it names and never another sink that shares the fingerprint.
type BaselineOccurrence struct {
	Fingerprint   string `json:"fingerprint"`
	OccurrenceKey string `json:"occurrence_key"`
}

// Baseline stores a set of finding fingerprints for suppression.
//
// Occurrences is nil for a legacy fingerprint-only baseline. When present it
// is the ONLY suppression authority for the baseline (see
// SARIFParser.resultToFinding); Fingerprints is then the distinct set of
// fingerprints the occurrences belong to, kept for listing and for readers
// that predate occurrence keys.
type Baseline struct {
	ID           string               `json:"id"`
	OrgID        string               `json:"org_id"`
	Repository   string               `json:"repository"`
	Branch       string               `json:"branch"`
	Fingerprints []string             `json:"fingerprints"`
	Occurrences  []BaselineOccurrence `json:"occurrences,omitempty"`
	// OccurrenceKeysStale: the row holds occurrence keys from an earlier
	// upload than its fingerprint list (an API version without occurrence
	// support upserted it since). They are not listed and not applied; the
	// row is matched as a legacy fingerprint baseline until re-uploaded.
	OccurrenceKeysStale bool      `json:"occurrence_keys_stale,omitempty"`
	CreatedAt           time.Time `json:"created_at"`
}

// BaselineUploadRequest is the payload for uploading a baseline.
//
// Occurrences is optional. Clients that send it get per-occurrence matching;
// clients that send only Fingerprints (older clients) get a legacy
// fingerprint-only baseline, whose matches are disclosed on every upload as
// "baseline match (legacy fingerprint)".
type BaselineUploadRequest struct {
	Repository   string               `json:"repository"`
	Branch       string               `json:"branch"`
	Fingerprints []string             `json:"fingerprints"`
	Occurrences  []BaselineOccurrence `json:"occurrences,omitempty"`
}
