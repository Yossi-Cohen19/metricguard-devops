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
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// Audit batch rank=21 — BaselineHandler integration coverage. Pins the
// upsert dedup contract (UNIQUE (org_id, repository, branch) → ON CONFLICT
// DO UPDATE), the 1 MiB body cap, the 100k fingerprint cap, the
// default-branch fallback, and the empty-fingerprint / missing-org / List
// round-trip behaviors. Skipped unless MG_TEST_DB_DSN points at a migrated
// PostgreSQL.

func newBaselineHandler(pool *pgxpool.Pool) *BaselineHandler {
	return NewBaselineHandler(pool, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func seedBaselineOrg(t *testing.T, pool *pgxpool.Pool, org string) {
	t.Helper()
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `DELETE FROM baselines WHERE org_id = $1`, org)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM baselines WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
}

func postBaseline(t *testing.T, h *BaselineHandler, org string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/baselines", bytes.NewReader(raw))
	if org != "" {
		req = req.WithContext(context.WithValue(context.Background(), orgIDKey, org))
	}
	rec := httptest.NewRecorder()
	h.Upload(rec, req)
	return rec
}

func getBaselines(t *testing.T, h *BaselineHandler, org string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/baselines", nil)
	req = req.WithContext(context.WithValue(context.Background(), orgIDKey, org))
	rec := httptest.NewRecorder()
	h.List(rec, req)
	return rec
}

func countBaselineRows(t *testing.T, pool *pgxpool.Pool, org, repo string) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM baselines WHERE org_id = $1 AND repository = $2`,
		org, repo,
	).Scan(&n); err != nil {
		t.Fatalf("count baselines: %v", err)
	}
	return n
}

func TestBaseline_UploadDedupesFingerprints(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_dedup"
	seedBaselineOrg(t, pool, org)

	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: []string{"abc", "def", "abc", "ghi", "def", "abc"},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("status: got %d want 201, body=%s", rec.Code, rec.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode resp: %v", err)
	}
	if got := resp["fingerprints"]; got != float64(3) {
		t.Fatalf("dedup count: got %v want 3 (deduped abc/def/ghi)", got)
	}
	if n := countBaselineRows(t, pool, org, "owner/repo"); n != 1 {
		t.Fatalf("row count: got %d want 1", n)
	}
}

func TestBaseline_UploadReplayUpdatesInPlace(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_replay"
	seedBaselineOrg(t, pool, org)

	body := model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: []string{"fp-1", "fp-2"},
	}

	first := postBaseline(t, h, org, body)
	if first.Code != http.StatusCreated {
		t.Fatalf("first upload: %d %s", first.Code, first.Body.String())
	}

	var createdAt1 time.Time
	if err := pool.QueryRow(context.Background(),
		`SELECT created_at FROM baselines WHERE org_id = $1 AND repository = $2 AND branch = $3`,
		org, body.Repository, body.Branch,
	).Scan(&createdAt1); err != nil {
		t.Fatalf("read created_at1: %v", err)
	}

	// Sleep one full second so the ON CONFLICT DO UPDATE timestamp moves
	// (Postgres NOW() resolves to microseconds but the comparison below
	// uses After() — even a microsecond difference is fine, but adding a
	// real gap removes any reliance on clock resolution).
	time.Sleep(50 * time.Millisecond)

	second := postBaseline(t, h, org, body)
	if second.Code != http.StatusCreated {
		t.Fatalf("replay upload: %d %s", second.Code, second.Body.String())
	}
	if n := countBaselineRows(t, pool, org, body.Repository); n != 1 {
		t.Fatalf("replay row count: got %d want 1 (ON CONFLICT DO UPDATE)", n)
	}
	var createdAt2 time.Time
	if err := pool.QueryRow(context.Background(),
		`SELECT created_at FROM baselines WHERE org_id = $1 AND repository = $2 AND branch = $3`,
		org, body.Repository, body.Branch,
	).Scan(&createdAt2); err != nil {
		t.Fatalf("read created_at2: %v", err)
	}
	if !createdAt2.After(createdAt1) {
		t.Fatalf("created_at did not advance on replay: %v → %v", createdAt1, createdAt2)
	}
}

func TestBaseline_UploadOverBodyCapReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_bodycap"
	seedBaselineOrg(t, pool, org)

	// Build an OVERCAP request body by stuffing a single fingerprint with
	// a value padded past the 1 MiB cap. This trips MaxBytesReader during
	// JSON decode, so we don't depend on the fingerprint-count cap firing.
	pad := strings.Repeat("A", baselineUploadMaxBytes+1024)
	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: []string{pad},
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("over-cap body: got status %d, want 400 (body: %s)", rec.Code, rec.Body.String())
	}
}

func TestBaseline_UploadOverFingerprintCapReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_fpcap"
	seedBaselineOrg(t, pool, org)

	// 100_001 short fingerprints — well over the 100k cap, still under the
	// 1 MiB body cap (5-byte fingerprints * 100_001 ≈ 700 KiB after JSON
	// envelope).
	fps := make([]string, baselineMaxFingerprints+1)
	for i := range fps {
		fps[i] = "fp-" + jString(i)
	}
	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: fps,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("over fingerprint cap: got %d want 400 (body: %s)", rec.Code, rec.Body.String())
	}
}

// jString returns a deterministic short string from an int — keeps the
// fingerprint-cap test compact without importing strconv twice or using
// fmt.Sprintf inside a tight loop.
func jString(i int) string {
	var buf [11]byte
	pos := len(buf)
	if i == 0 {
		pos--
		buf[pos] = '0'
	} else {
		for i > 0 {
			pos--
			buf[pos] = byte('0' + i%10)
			i /= 10
		}
	}
	return string(buf[pos:])
}

func TestBaseline_UploadMissingOrgReturns401(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	rec := postBaseline(t, h, "", model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: []string{"fp-1"},
	})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("missing org: got %d want 401 (body: %s)", rec.Code, rec.Body.String())
	}
}

func TestBaseline_UploadEmptyFingerprintsReturns400(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_empty_fp"
	seedBaselineOrg(t, pool, org)

	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: []string{},
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty fingerprints: got %d want 400 (body: %s)", rec.Code, rec.Body.String())
	}
}

func TestBaseline_UploadDefaultBranchFallback(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_default_branch"
	seedBaselineOrg(t, pool, org)

	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "",
		Fingerprints: []string{"fp-1"},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("default branch fallback: %d %s", rec.Code, rec.Body.String())
	}
	var stored string
	if err := pool.QueryRow(context.Background(),
		`SELECT branch FROM baselines WHERE org_id = $1 AND repository = $2`,
		org, "owner/repo",
	).Scan(&stored); err != nil {
		t.Fatalf("read branch: %v", err)
	}
	if stored != "main" {
		t.Fatalf("default branch: got %q want \"main\"", stored)
	}
}

func TestBaseline_ListRoundTripsDeduped(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_list_roundtrip"
	seedBaselineOrg(t, pool, org)

	postRec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository:   "owner/repo",
		Branch:       "main",
		Fingerprints: []string{"alpha", "beta", "alpha", "gamma", "beta"},
	})
	if postRec.Code != http.StatusCreated {
		t.Fatalf("seed upload: %d %s", postRec.Code, postRec.Body.String())
	}

	rec := getBaselines(t, h, org)
	if rec.Code != http.StatusOK {
		t.Fatalf("list: got %d want 200 (body: %s)", rec.Code, rec.Body.String())
	}
	var baselines []model.Baseline
	if err := json.Unmarshal(rec.Body.Bytes(), &baselines); err != nil {
		t.Fatalf("decode list resp: %v", err)
	}
	if n := len(baselines); n != 1 {
		t.Fatalf("baselines count: got %d want 1", n)
	}
	got := baselines[0].Fingerprints
	if len(got) != 3 {
		t.Fatalf("list deduped len: got %d want 3 (alpha/beta/gamma)", len(got))
	}
	seen := map[string]int{}
	for _, fp := range got {
		seen[fp]++
	}
	for _, want := range []string{"alpha", "beta", "gamma"} {
		if seen[want] != 1 {
			t.Fatalf("list dedup: want exactly one %q, got %d (set=%v)", want, seen[want], got)
		}
	}
}

// R7-015 — an upload with occurrences round-trips through List, and a later
// legacy (fingerprint-only) upload for the same branch clears the stored
// occurrence keys rather than leaving them to outrank the new set.
func TestBaseline_UploadOccurrencesRoundTrip(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_occurrences"
	seedBaselineOrg(t, pool, org)

	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository: "owner/repo",
		Branch:     "main",
		Occurrences: []model.BaselineOccurrence{
			{Fingerprint: "fp1", OccurrenceKey: "k1"},
			{Fingerprint: "fp1", OccurrenceKey: "k1"},
			{Fingerprint: "fp1", OccurrenceKey: "k2"},
		},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("occurrence upload: %d %s", rec.Code, rec.Body.String())
	}
	list := getBaselines(t, h, org)
	var baselines []model.Baseline
	if err := json.Unmarshal(list.Body.Bytes(), &baselines); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(baselines) != 1 {
		t.Fatalf("baselines = %d, want 1", len(baselines))
	}
	got := baselines[0]
	if len(got.Occurrences) != 2 || got.Occurrences[0] != (model.BaselineOccurrence{Fingerprint: "fp1", OccurrenceKey: "k1"}) ||
		got.Occurrences[1] != (model.BaselineOccurrence{Fingerprint: "fp1", OccurrenceKey: "k2"}) {
		t.Fatalf("listed occurrences = %v, want [fp1/k1 fp1/k2]", got.Occurrences)
	}
	if len(got.Fingerprints) != 1 || got.Fingerprints[0] != "fp1" {
		t.Fatalf("listed fingerprints = %v, want [fp1]", got.Fingerprints)
	}

	legacy := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository: "owner/repo", Branch: "main", Fingerprints: []string{"fp2"},
	})
	if legacy.Code != http.StatusCreated {
		t.Fatalf("legacy re-upload: %d %s", legacy.Code, legacy.Body.String())
	}
	var stillHasKeys bool
	if err := pool.QueryRow(context.Background(),
		`SELECT occurrence_keys IS NOT NULL FROM baselines WHERE org_id = $1 AND repository = $2 AND branch = $3`,
		org, "owner/repo", "main",
	).Scan(&stillHasKeys); err != nil {
		t.Fatalf("read occurrence_keys: %v", err)
	}
	if stillHasKeys {
		t.Fatalf("legacy re-upload must clear occurrence_keys (NULL), it kept them")
	}
}

// R7-015 conditions C1: the occurrence-aware writer stamps
// occurrence_keys_created_at = created_at; after an old-image
// fingerprints-only upsert (verbatim d372eda5f SQL) the keys are stale, so
// List neither lists nor claims them and flags the row.
func TestBaseline_OldWriterUpsertMarksOccurrenceKeysStale(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	h := newBaselineHandler(pool)
	const org = "org_baseline_occ_stale"
	seedBaselineOrg(t, pool, org)

	rec := postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository: "owner/repo", Branch: "main",
		Occurrences: []model.BaselineOccurrence{{Fingerprint: "fp1", OccurrenceKey: "k1"}},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("occurrence upload: %d %s", rec.Code, rec.Body.String())
	}
	var same bool
	if err := pool.QueryRow(context.Background(),
		`SELECT occurrence_keys_created_at = created_at FROM baselines WHERE org_id = $1`, org,
	).Scan(&same); err != nil || !same {
		t.Fatalf("writer must stamp occurrence_keys_created_at = created_at (same=%v err=%v)", same, err)
	}

	fpJSON, _ := json.Marshal([]string{"fp2"})
	if _, err := pool.Exec(context.Background(), `
		INSERT INTO baselines (org_id, repository, branch, fingerprints)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (org_id, repository, branch) DO UPDATE
		   SET fingerprints = EXCLUDED.fingerprints,
		       created_at   = NOW()`, org, "owner/repo", "main", fpJSON); err != nil {
		t.Fatalf("old-writer upsert: %v", err)
	}
	var baselines []model.Baseline
	if err := json.Unmarshal(getBaselines(t, h, org).Body.Bytes(), &baselines); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(baselines) != 1 || !baselines[0].OccurrenceKeysStale || len(baselines[0].Occurrences) != 0 {
		t.Fatalf("after old-writer upsert: %+v; want one row, occurrence_keys_stale, no occurrences", baselines)
	}

	// A fresh occurrence upload makes the row current again.
	rec = postBaseline(t, h, org, model.BaselineUploadRequest{
		Repository: "owner/repo", Branch: "main",
		Occurrences: []model.BaselineOccurrence{{Fingerprint: "fp2", OccurrenceKey: "k2"}},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("re-upload: %d %s", rec.Code, rec.Body.String())
	}
	baselines = nil
	if err := json.Unmarshal(getBaselines(t, h, org).Body.Bytes(), &baselines); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(baselines) != 1 || baselines[0].OccurrenceKeysStale || len(baselines[0].Occurrences) != 1 {
		t.Fatalf("after re-upload: %+v; want current occurrences", baselines)
	}
}
