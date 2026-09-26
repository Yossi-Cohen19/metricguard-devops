package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/metricguard/api/internal/model"
	"github.com/metricguard/api/internal/parser"
)

// R7-015 — baseline upload with per-occurrence keys. No DB: the upsert is
// captured by lastCaptureDB (integrations_last_test.go) and its bound
// arguments are asserted directly.

func newCapturedBaselineHandler() (*BaselineHandler, *lastCaptureDB) {
	db := &lastCaptureDB{queryRow: &rowStub{scan: func(dest ...any) error {
		*(dest[0].(*string)) = "bl-1"
		return nil
	}}}
	return NewBaselineHandler(db, slog.New(slog.NewTextHandler(io.Discard, nil))), db
}

func postCapturedBaseline(t *testing.T, h *BaselineHandler, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/baselines", bytes.NewReader([]byte(body)))
	req = req.WithContext(context.WithValue(context.Background(), orgIDKey, "org_bl_unit"))
	rec := httptest.NewRecorder()
	h.Upload(rec, req)
	var resp map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	return rec, resp
}

func TestBaselineUpload_OccurrencesStoredDeduped(t *testing.T) {
	h, db := newCapturedBaselineHandler()
	rec, resp := postCapturedBaseline(t, h, `{"repository":"owner/repo","branch":"release","occurrences":[
	  {"fingerprint":"fp1","occurrence_key":"k1"},
	  {"fingerprint":"fp1","occurrence_key":"k1"},
	  {"fingerprint":"fp1","occurrence_key":"k2"},
	  {"fingerprint":"fp2","occurrence_key":"k3"}]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d, want 201 (body %s)", rec.Code, rec.Body.String())
	}
	if resp["occurrences"] != float64(3) || resp["fingerprints"] != float64(2) || resp["matching"] != "occurrence" {
		t.Fatalf("response = %v; want occurrences=3 fingerprints=2 matching=occurrence", resp)
	}
	if len(db.queryRowArgs) != 5 {
		t.Fatalf("upsert args = %d, want 5 (org, repo, branch, fingerprints, occurrence_keys)", len(db.queryRowArgs))
	}
	if db.queryRowArgs[2] != "release" {
		t.Fatalf("branch arg = %v, want release", db.queryRowArgs[2])
	}
	var fps []string
	if err := json.Unmarshal(db.queryRowArgs[3].([]byte), &fps); err != nil {
		t.Fatalf("fingerprints arg: %v", err)
	}
	if len(fps) != 2 || fps[0] != "fp1" || fps[1] != "fp2" {
		t.Fatalf("stored fingerprints = %v, want [fp1 fp2]", fps)
	}
	raw, ok := db.queryRowArgs[4].([]byte)
	if !ok {
		t.Fatalf("occurrence_keys arg = %T, want JSON bytes", db.queryRowArgs[4])
	}
	var occ []model.BaselineOccurrence
	if err := json.Unmarshal(raw, &occ); err != nil {
		t.Fatalf("occurrence_keys arg: %v", err)
	}
	want := []model.BaselineOccurrence{
		{Fingerprint: "fp1", OccurrenceKey: "k1"},
		{Fingerprint: "fp1", OccurrenceKey: "k2"},
		{Fingerprint: "fp2", OccurrenceKey: "k3"},
	}
	if len(occ) != len(want) {
		t.Fatalf("stored occurrences = %v, want %v", occ, want)
	}
	for i := range want {
		if occ[i] != want[i] {
			t.Fatalf("stored occurrences = %v, want %v", occ, want)
		}
	}
	if !strings.Contains(db.queryRowSQL, "occurrence_keys = EXCLUDED.occurrence_keys") {
		t.Fatalf("upsert must overwrite occurrence_keys on conflict: %s", db.queryRowSQL)
	}
}

// Old clients send only fingerprints: the row is a legacy baseline
// (occurrence_keys NULL), and a re-upload clears keys a previous occurrence
// upload left behind (the upsert overwrites the column with NULL).
func TestBaselineUpload_LegacyFingerprintsStoreNullOccurrences(t *testing.T) {
	h, db := newCapturedBaselineHandler()
	rec, resp := postCapturedBaseline(t, h, `{"repository":"owner/repo","fingerprints":["fp1","fp1","fp2"]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d, want 201 (body %s)", rec.Code, rec.Body.String())
	}
	if resp["matching"] != "legacy_fingerprint" || resp["fingerprints"] != float64(2) || resp["occurrences"] != float64(0) {
		t.Fatalf("response = %v; want legacy_fingerprint, 2 fingerprints, 0 occurrences", resp)
	}
	if db.queryRowArgs[2] != model.DefaultBaselineBranch {
		t.Fatalf("branch arg = %v, want default %q", db.queryRowArgs[2], model.DefaultBaselineBranch)
	}
	if db.queryRowArgs[4] != nil {
		t.Fatalf("occurrence_keys arg = %v, want nil (SQL NULL) for a legacy upload", db.queryRowArgs[4])
	}
}

func TestBaselineUpload_RejectsInvalidShapes(t *testing.T) {
	cases := map[string]string{
		"no fingerprints or occurrences": `{"repository":"owner/repo"}`,
		"occurrence without key":         `{"repository":"owner/repo","occurrences":[{"fingerprint":"fp1","occurrence_key":""}]}`,
		"occurrence without fingerprint": `{"repository":"owner/repo","occurrences":[{"fingerprint":"","occurrence_key":"k1"}]}`,
		"fingerprint not covered":        `{"repository":"owner/repo","fingerprints":["fp9"],"occurrences":[{"fingerprint":"fp1","occurrence_key":"k1"}]}`,
		"missing repository":             `{"occurrences":[{"fingerprint":"fp1","occurrence_key":"k1"}]}`,
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			h, db := newCapturedBaselineHandler()
			rec, _ := postCapturedBaseline(t, h, body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status %d, want 400 (body %s)", rec.Code, rec.Body.String())
			}
			if db.queryRowSQL != "" {
				t.Fatalf("rejected upload must not reach the DB: %s", db.queryRowSQL)
			}
		})
	}
}

// Both fingerprints and a consistent occurrence list (a transition client
// that also serves older servers) is accepted as an occurrence baseline.
func TestBaselineUpload_FingerprintsCoveredByOccurrencesAccepted(t *testing.T) {
	h, db := newCapturedBaselineHandler()
	rec, resp := postCapturedBaseline(t, h, `{"repository":"owner/repo","fingerprints":["fp1"],
	  "occurrences":[{"fingerprint":"fp1","occurrence_key":"k1"}]}`)
	if rec.Code != http.StatusCreated || resp["matching"] != "occurrence" {
		t.Fatalf("status %d resp %v; want 201 occurrence", rec.Code, resp)
	}
	if db.queryRowArgs[4] == nil {
		t.Fatalf("occurrence_keys must be stored")
	}
}

func TestNormalizeBaselineUpload_OccurrenceCap(t *testing.T) {
	build := func(n int) model.BaselineUploadRequest {
		occ := make([]model.BaselineOccurrence, n)
		for i := range occ {
			occ[i] = model.BaselineOccurrence{Fingerprint: "fp", OccurrenceKey: "k" + jString(i)}
		}
		return model.BaselineUploadRequest{Repository: "owner/repo", Occurrences: occ}
	}
	if _, err := normalizeBaselineUpload(build(baselineMaxFingerprints)); err != nil {
		t.Fatalf("at the cap: %v", err)
	}
	if _, err := normalizeBaselineUpload(build(baselineMaxFingerprints + 1)); err == nil {
		t.Fatalf("over the occurrence cap must be rejected")
	}
}

func TestBaselineUpload_OccurrencesOverBodyCapReturns400(t *testing.T) {
	h, db := newCapturedBaselineHandler()
	var b strings.Builder
	b.WriteString(`{"repository":"owner/repo","occurrences":[`)
	for i := 0; b.Len() <= baselineUploadMaxBytes; i++ {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(`{"fingerprint":"0123456789abcdef","occurrence_key":"` + jString(i) + `"}`)
	}
	b.WriteString(`]}`)
	rec, _ := postCapturedBaseline(t, h, b.String())
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("over-cap occurrences body: status %d, want 400", rec.Code)
	}
	if db.queryRowSQL != "" {
		t.Fatalf("over-cap upload must not reach the DB")
	}
}

// The SARIF upload response discloses a default-branch fallback and any
// legacy fingerprint-only matches (the re-baseline prompt).
func TestBaselineDisclosure(t *testing.T) {
	if got := baselineDisclosure(&parser.ParseResult{}, "feature/x"); got != "" {
		t.Fatalf("no baseline: %q, want empty", got)
	}
	own := &parser.ParseResult{BaselineBranch: "release", BaselineSource: parser.BaselineSourceUploadBranch,
		BaselineMatching: parser.BaselineMatchingOccurrence}
	if got := baselineDisclosure(own, "release"); got != "" {
		t.Fatalf("own occurrence baseline: %q, want empty", got)
	}
	fallback := &parser.ParseResult{BaselineBranch: "main", BaselineSource: parser.BaselineSourceDefaultBranch,
		BaselineMatching: parser.BaselineMatchingLegacyFingerprint, BaselineLegacyFingerprintMatches: 4}
	got := baselineDisclosure(fallback, "feature/x")
	for _, want := range []string{`default branch "main"`, `branch "feature/x" has none`, "4 suppressed by a legacy fingerprint-only baseline"} {
		if !strings.Contains(got, want) {
			t.Fatalf("disclosure %q missing %q", got, want)
		}
	}
	if got := baselineDisclosure(&parser.ParseResult{BaselineBranch: "main", BaselineSource: parser.BaselineSourceDefaultBranch}, ""); !strings.Contains(got, "upload named no branch") {
		t.Fatalf("empty upload branch: %q", got)
	}
}

// The stored branch is trimmed the same way the parser trims the upload
// branch it looks baselines up by; a blank branch is the default branch.
func TestBaselineUpload_BranchTrimmed(t *testing.T) {
	for body, want := range map[string]string{
		`{"repository":"owner/repo","branch":"  release  ","fingerprints":["fp1"]}`: "release",
		`{"repository":"owner/repo","branch":"   ","fingerprints":["fp1"]}`:         model.DefaultBaselineBranch,
	} {
		h, db := newCapturedBaselineHandler()
		rec, _ := postCapturedBaseline(t, h, body)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d (body %s)", rec.Code, rec.Body.String())
		}
		if db.queryRowArgs[2] != want {
			t.Fatalf("stored branch = %q, want %q", db.queryRowArgs[2], want)
		}
	}
}
