package handler

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/metricguard/api/internal/model"
)

func policyHashFor(body string) string {
	sum := sha256.Sum256([]byte(body))
	return hex.EncodeToString(sum[:])
}

// TestPolicyUploadRequest_PolicyBodyRoundTrip is a pure JSON-decode test:
// proves that the new policy_body field round-trips through
// PolicyUploadRequest and that omitempty drops the field when absent on
// encode (so CLIs that don't send the body keep producing byte-identical
// uploads).
func TestPolicyUploadRequest_PolicyBodyRoundTrip(t *testing.T) {
	in := []byte(`{"report_id":"r1","policy_hash":"h1","passed":true,"violations":[],"policy_body":"fail_on:\n  critical: 0\n"}`)
	var req model.PolicyUploadRequest
	if err := json.Unmarshal(in, &req); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if req.PolicyBody != "fail_on:\n  critical: 0\n" {
		t.Errorf("policy_body: got %q", req.PolicyBody)
	}

	// Encode without policy_body — omitempty must drop the key entirely.
	bare := model.PolicyUploadRequest{
		ReportID:   "r2",
		PolicyHash: "h2",
		Passed:     true,
		Violations: []model.PolicyViolation{},
	}
	out, err := json.Marshal(bare)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	if bytes.Contains(out, []byte("policy_body")) {
		t.Errorf("policy_body key should be omitted when empty: %s", out)
	}
}

// policyBodiesTestSetup prepares an org + sarif report row for an
// integration-style policy body test. Skips when MG_TEST_DB_DSN is absent.
func policyBodiesTestSetup(t *testing.T) (*PolicyHandler, context.Context, string, string, func()) {
	t.Helper()
	pool := b1TestPool(t)
	ctx := context.Background()

	org := "org_pb_" + uuid.NewString()[:8]
	reportID := uuid.NewString()

	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		pool.Close()
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, org, "acme/widgets",
	); err != nil {
		pool.Close()
		t.Fatalf("seed sarif_reports: %v", err)
	}

	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := NewPolicyHandler(pool, quiet)

	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM policy_bodies WHERE org_id=$1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM policy_results WHERE report_id=$1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id=$1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id=$1`, org)
		pool.Close()
	}
	return h, ctx, org, reportID, cleanup
}

// uploadPolicy drives PolicyHandler.Upload with the given body and org.
func uploadPolicy(t *testing.T, h *PolicyHandler, org string, body model.PolicyUploadRequest) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/policies/results", bytes.NewReader(raw))
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	rec := httptest.NewRecorder()
	h.Upload(rec, req)
	return rec
}

// getBody drives PolicyHandler.GetBody for the given policy hash + org.
func getBody(t *testing.T, h *PolicyHandler, org, hash string) *httptest.ResponseRecorder {
	t.Helper()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("policy_hash", hash)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/policies/bodies/"+hash, nil)
	req = req.WithContext(context.WithValue(
		context.WithValue(req.Context(), chi.RouteCtxKey, rctx),
		orgIDKey, org,
	))
	rec := httptest.NewRecorder()
	h.GetBody(rec, req)
	return rec
}

// TestPolicyBodies_UploadAndGet_HappyPath proves the Upload path inserts
// into policy_bodies when policy_body is present, and GetBody returns the
// stored YAML.
func TestPolicyBodies_UploadAndGet_HappyPath(t *testing.T) {
	h, _, org, reportID, cleanup := policyBodiesTestSetup(t)
	defer cleanup()

	policyBody := "fail_on:\n  critical: 0\n  high: 10\n"
	policyHash := policyHashFor(policyBody)

	rec := uploadPolicy(t, h, org, model.PolicyUploadRequest{
		ReportID:   reportID,
		PolicyHash: policyHash,
		Passed:     true,
		Violations: []model.PolicyViolation{},
		PolicyBody: policyBody,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("Upload status %d: %s", rec.Code, rec.Body.String())
	}

	rec = getBody(t, h, org, policyHash)
	if rec.Code != http.StatusOK {
		t.Fatalf("GetBody status %d: %s", rec.Code, rec.Body.String())
	}
	var got map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got["policy_hash"] != policyHash {
		t.Errorf("policy_hash: got %q", got["policy_hash"])
	}
	if got["body"] != policyBody {
		t.Errorf("body: got %q want %q", got["body"], policyBody)
	}
}

// TestPolicyBodies_GetBody_404 proves an unknown hash returns 404 (and
// not 200 with empty body — the dashboard must distinguish "absent" from
// "stored as empty string").
func TestPolicyBodies_GetBody_404(t *testing.T) {
	h, _, org, _, cleanup := policyBodiesTestSetup(t)
	defer cleanup()

	rec := getBody(t, h, org, "absenthash000000000000000000000000000000000000000000000000000000")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d: %s", rec.Code, rec.Body.String())
	}
}

// TestPolicyBodies_UploadWithoutBody_NoInsert proves that omitting
// policy_body keeps the policy_bodies table untouched — guarantees
// byte-identical behavior for CLIs that don't yet send the body.
func TestPolicyBodies_UploadWithoutBody_NoInsert(t *testing.T) {
	h, ctx, org, reportID, cleanup := policyBodiesTestSetup(t)
	defer cleanup()

	policyHash := "hashnobody0000000000000000000000000000000000000000000000000000000"
	rec := uploadPolicy(t, h, org, model.PolicyUploadRequest{
		ReportID:   reportID,
		PolicyHash: policyHash,
		Passed:     true,
		Violations: []model.PolicyViolation{},
		// PolicyBody intentionally empty
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("Upload status %d: %s", rec.Code, rec.Body.String())
	}

	// b1TestPool returned a pool; reach back through the handler to count rows.
	// We use a fresh pool query via the handler's DB interface.
	var count int
	if err := h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM policy_bodies WHERE policy_hash=$1 AND org_id=$2`,
		policyHash, org,
	).Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 0 {
		t.Errorf("policy_bodies count: got %d, want 0", count)
	}
}

// TestPolicyBodies_ReUpload_BumpsLastSeen proves re-uploading the same
// (policy_hash, org_id) preserves first_seen_at and advances last_seen_at
// (ON CONFLICT … DO UPDATE).
func TestPolicyBodies_ReUpload_BumpsLastSeen(t *testing.T) {
	h, ctx, org, reportID, cleanup := policyBodiesTestSetup(t)
	defer cleanup()

	policyBody := "fail_on:\n  critical: 0\n"
	policyHash := policyHashFor(policyBody)

	rec := uploadPolicy(t, h, org, model.PolicyUploadRequest{
		ReportID:   reportID,
		PolicyHash: policyHash,
		Passed:     true,
		Violations: []model.PolicyViolation{},
		PolicyBody: policyBody,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("first Upload status %d: %s", rec.Code, rec.Body.String())
	}

	var firstSeen1, lastSeen1 time.Time
	if err := h.db.QueryRow(ctx,
		`SELECT first_seen_at, last_seen_at FROM policy_bodies WHERE policy_hash=$1 AND org_id=$2`,
		policyHash, org,
	).Scan(&firstSeen1, &lastSeen1); err != nil {
		t.Fatalf("read after first upload: %v", err)
	}

	// Sleep enough that NOW() advances measurably.
	time.Sleep(50 * time.Millisecond)

	rec = uploadPolicy(t, h, org, model.PolicyUploadRequest{
		ReportID:   reportID,
		PolicyHash: policyHash,
		Passed:     true,
		Violations: []model.PolicyViolation{},
		PolicyBody: policyBody,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("second Upload status %d: %s", rec.Code, rec.Body.String())
	}

	var firstSeen2, lastSeen2 time.Time
	if err := h.db.QueryRow(ctx,
		`SELECT first_seen_at, last_seen_at FROM policy_bodies WHERE policy_hash=$1 AND org_id=$2`,
		policyHash, org,
	).Scan(&firstSeen2, &lastSeen2); err != nil {
		t.Fatalf("read after second upload: %v", err)
	}

	if !firstSeen1.Equal(firstSeen2) {
		t.Errorf("first_seen_at must not change: %v -> %v", firstSeen1, firstSeen2)
	}
	if !lastSeen2.After(lastSeen1) {
		t.Errorf("last_seen_at must advance: %v -> %v", lastSeen1, lastSeen2)
	}
}

func TestNormalizePolicyHistoryClearRequest(t *testing.T) {
	cases := []struct {
		name    string
		req     policyHistoryClearRequest
		wantErr bool
	}{
		{"all", policyHistoryClearRequest{Mode: "all"}, false},
		{"older 30", policyHistoryClearRequest{Mode: "older_than", OlderThanDays: 30}, false},
		{"older 90", policyHistoryClearRequest{Mode: "older_than", OlderThanDays: 90}, false},
		{"older invalid", policyHistoryClearRequest{Mode: "older_than", OlderThanDays: 7}, true},
		{"unknown", policyHistoryClearRequest{Mode: "recent"}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, _, err := normalizePolicyHistoryClearRequest(tc.req)
			if tc.wantErr && err == nil {
				t.Fatal("expected error")
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
		})
	}
}

func TestPolicyClearHistoryRequiresDashboardProxyToken(t *testing.T) {
	h := NewPolicyHandler(nil, quietOrgSettingsLogger(), "internal-token")
	req := httptest.NewRequest(
		http.MethodDelete,
		"/api/v1/policies/results",
		bytes.NewReader([]byte(`{"mode":"all"}`)),
	)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, "org_policy_clear_proxy"))
	rec := httptest.NewRecorder()

	h.ClearHistory(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body.String())
	}
}

func seedPolicyClearResult(t *testing.T, h *PolicyHandler, org, repo, policyHash string, evaluatedAt time.Time) string {
	t.Helper()
	ctx := context.Background()
	reportID := uuid.NewString()
	if _, err := h.db.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org %s: %v", org, err)
	}
	if _, err := h.db.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report, created_at)
		 VALUES ($1, $2, $3, '{}'::jsonb, $4)`,
		reportID, org, repo, evaluatedAt,
	); err != nil {
		t.Fatalf("seed sarif report: %v", err)
	}
	var resultID string
	if err := h.db.QueryRow(ctx,
		`INSERT INTO policy_results (report_id, org_id, policy_hash, passed, violations, evaluated_at)
		 VALUES ($1, $2, $3, true, '[]'::jsonb, $4)
		 RETURNING id`,
		reportID, org, policyHash, evaluatedAt,
	).Scan(&resultID); err != nil {
		t.Fatalf("seed policy result: %v", err)
	}
	return resultID
}

func deletePolicyHistory(t *testing.T, h *PolicyHandler, org string, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodDelete, "/api/v1/policies/results", bytes.NewReader([]byte(body)))
	req.Header.Set("X-MG-Actor-User-ID", "user_policy_admin")
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	rec := httptest.NewRecorder()
	h.ClearHistory(rec, req)
	return rec
}

func TestPolicyClearHistoryOlderThan_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	h := NewPolicyHandler(pool, quietOrgSettingsLogger())

	orgA := "org_policy_clear_old_" + uuid.NewString()[:8]
	orgB := "org_policy_clear_other_" + uuid.NewString()[:8]
	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id IN ($1, $2)`, orgA, orgB)
		_, _ = pool.Exec(ctx, `DELETE FROM policy_results WHERE org_id IN ($1, $2)`, orgA, orgB)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id IN ($1, $2)`, orgA, orgB)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id IN ($1, $2)`, orgA, orgB)
	}
	cleanup()
	t.Cleanup(cleanup)

	oldAt := time.Now().Add(-45 * 24 * time.Hour)
	recentAt := time.Now().Add(-10 * 24 * time.Hour)
	seedPolicyClearResult(t, h, orgA, "acme/old", "hash-old-a", oldAt)
	seedPolicyClearResult(t, h, orgA, "acme/recent", "hash-recent-a", recentAt)
	seedPolicyClearResult(t, h, orgB, "other/old", "hash-old-b", oldAt)

	rec := deletePolicyHistory(t, h, orgA, `{"mode":"older_than","older_than_days":30}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear older-than status %d, body %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Deleted   int `json:"deleted"`
		Remaining int `json:"remaining"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if resp.Deleted != 1 || resp.Remaining != 1 {
		t.Fatalf("response = %+v, want deleted=1 remaining=1", resp)
	}

	var orgACount, orgBCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM policy_results WHERE org_id = $1`, orgA).Scan(&orgACount)
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM policy_results WHERE org_id = $1`, orgB).Scan(&orgBCount)
	if orgACount != 1 || orgBCount != 1 {
		t.Fatalf("policy_results counts orgA=%d orgB=%d, want 1/1", orgACount, orgBCount)
	}

	var action, actor string
	var after []byte
	if err := pool.QueryRow(ctx,
		`SELECT action, actor_user_id, after_state
		   FROM admin_audit_log
		  WHERE org_id = $1 AND action = 'policy.history.clear'
		  ORDER BY created_at DESC LIMIT 1`,
		orgA,
	).Scan(&action, &actor, &after); err != nil {
		t.Fatalf("read audit row: %v", err)
	}
	if action != "policy.history.clear" || actor != "user_policy_admin" {
		t.Fatalf("audit action/actor = %q/%q", action, actor)
	}
	if !bytes.Contains(after, []byte(`"deleted": 1`)) &&
		!bytes.Contains(after, []byte(`"deleted":1`)) {
		t.Fatalf("audit after_state missing deleted count: %s", after)
	}
}

func TestPolicyClearHistoryAllKeepsReportsAndPolicyBodies_DB(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	ctx := context.Background()
	h := NewPolicyHandler(pool, quietOrgSettingsLogger())

	org := "org_policy_clear_all_" + uuid.NewString()[:8]
	cleanup := func() {
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM policy_bodies WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM policy_results WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id = $1`, org)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	}
	cleanup()
	t.Cleanup(cleanup)

	policyHash := "hash-clear-all"
	seedPolicyClearResult(t, h, org, "acme/service-a", policyHash, time.Now().Add(-24*time.Hour))
	seedPolicyClearResult(t, h, org, "acme/service-b", policyHash, time.Now())
	if _, err := pool.Exec(ctx,
		`INSERT INTO policy_bodies (policy_hash, org_id, body)
		 VALUES ($1, $2, 'fail_on:\n  critical: 0\n')
		 ON CONFLICT (policy_hash, org_id) DO NOTHING`,
		policyHash, org,
	); err != nil {
		t.Fatalf("seed policy body: %v", err)
	}

	rec := deletePolicyHistory(t, h, org, `{"mode":"all"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear all status %d, body %s", rec.Code, rec.Body.String())
	}

	var policyCount, reportCount, bodyCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM policy_results WHERE org_id = $1`, org).Scan(&policyCount)
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM sarif_reports WHERE org_id = $1`, org).Scan(&reportCount)
	_ = pool.QueryRow(ctx, `SELECT COUNT(*) FROM policy_bodies WHERE org_id = $1`, org).Scan(&bodyCount)
	if policyCount != 0 {
		t.Fatalf("policy_results count = %d, want 0", policyCount)
	}
	if reportCount != 2 || bodyCount != 1 {
		t.Fatalf("reports/bodies counts = %d/%d, want 2/1", reportCount, bodyCount)
	}
}

// listResults drives PolicyHandler.Results for the given org and returns the
// decoded list of policy-result-with-body rows. Mirrors the local anon struct
// in policy.go so the test can read policy_body directly.
func listResults(t *testing.T, h *PolicyHandler, org string) []struct {
	model.PolicyResult
	Repository string  `json:"repository"`
	PolicyBody *string `json:"policy_body,omitempty"`
} {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/policies/results", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	rec := httptest.NewRecorder()
	h.Results(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("Results status %d: %s", rec.Code, rec.Body.String())
	}
	var out []struct {
		model.PolicyResult
		Repository string  `json:"repository"`
		PolicyBody *string `json:"policy_body,omitempty"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return out
}

// TestPolicyResults_WithMatchingBody_BodyPopulated proves the rank=42 LEFT
// JOIN populates policy_body when a body exists for the same (policy_hash,
// org_id) pair.
func TestPolicyResults_WithMatchingBody_BodyPopulated(t *testing.T) {
	h, _, org, reportID, cleanup := policyBodiesTestSetup(t)
	defer cleanup()

	policyBody := "fail_on:\n  critical: 0\n"
	policyHash := policyHashFor(policyBody)

	rec := uploadPolicy(t, h, org, model.PolicyUploadRequest{
		ReportID: reportID, PolicyHash: policyHash, Passed: true,
		Violations: []model.PolicyViolation{}, PolicyBody: policyBody,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("Upload status %d: %s", rec.Code, rec.Body.String())
	}

	results := listResults(t, h, org)
	if len(results) == 0 {
		t.Fatal("expected at least 1 result row")
	}
	var found bool
	for _, r := range results {
		if r.PolicyHash == policyHash {
			found = true
			if r.PolicyBody == nil {
				t.Fatalf("policy_body must be populated for hash %q, got nil", policyHash)
			}
			if *r.PolicyBody != policyBody {
				t.Errorf("policy_body: got %q want %q", *r.PolicyBody, policyBody)
			}
			break
		}
	}
	if !found {
		t.Fatalf("result row for hash %q not in list", policyHash)
	}
}

// TestPolicyResults_NoMatchingBody_OmitEmpty proves the rank=42 LEFT JOIN
// returns rows with no policy_bodies match — policy_body must be omitted
// from the JSON (LEFT not INNER, so the result row still appears).
func TestPolicyResults_NoMatchingBody_OmitEmpty(t *testing.T) {
	h, _, org, reportID, cleanup := policyBodiesTestSetup(t)
	defer cleanup()

	policyHash := "hashresult_no_body0000000000000000000000000000000000000000000000"

	rec := uploadPolicy(t, h, org, model.PolicyUploadRequest{
		ReportID: reportID, PolicyHash: policyHash, Passed: true,
		Violations: []model.PolicyViolation{},
		// PolicyBody intentionally empty — Upload skips the policy_bodies insert.
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("Upload status %d: %s", rec.Code, rec.Body.String())
	}

	// JSON-level omitempty check: re-render the list and confirm the
	// policy_body key is absent from the matching row.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/policies/results", nil)
	req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
	rec = httptest.NewRecorder()
	h.Results(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("Results status %d", rec.Code)
	}
	var raw []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode: %v", err)
	}
	var found bool
	for _, row := range raw {
		if row["policy_hash"] == policyHash {
			found = true
			if _, present := row["policy_body"]; present {
				t.Errorf("policy_body must be omitted for a row with no matching body, got %v", row["policy_body"])
			}
			break
		}
	}
	if !found {
		t.Fatalf("LEFT JOIN must keep the row even with no matching body; hash %q missing", policyHash)
	}
}

// TestPolicyResults_CrossOrgBody_NotLeaked proves the policy_bodies join is
// scoped on (policy_hash, org_id), so a body uploaded by another org with
// the same hash never bleeds into this org's Results.
func TestPolicyResults_CrossOrgBody_NotLeaked(t *testing.T) {
	// Org A: uploads body. Org B: uploads result with the same hash but no body.
	// Org B's Results.policy_body must be NULL/omitted.
	hA, ctxA, orgA, reportA, cleanupA := policyBodiesTestSetup(t)
	defer cleanupA()
	hB, _, orgB, reportB, cleanupB := policyBodiesTestSetup(t)
	defer cleanupB()
	_ = ctxA

	orgABody := "fail_on:\n  critical: 0\n  high: 10\n"
	sharedHash := policyHashFor(orgABody)

	if rec := uploadPolicy(t, hA, orgA, model.PolicyUploadRequest{
		ReportID: reportA, PolicyHash: sharedHash, Passed: true,
		Violations: []model.PolicyViolation{}, PolicyBody: orgABody,
	}); rec.Code != http.StatusCreated {
		t.Fatalf("orgA Upload: %d %s", rec.Code, rec.Body.String())
	}
	if rec := uploadPolicy(t, hB, orgB, model.PolicyUploadRequest{
		ReportID: reportB, PolicyHash: sharedHash, Passed: true,
		Violations: []model.PolicyViolation{},
		// orgB intentionally omits PolicyBody.
	}); rec.Code != http.StatusCreated {
		t.Fatalf("orgB Upload: %d %s", rec.Code, rec.Body.String())
	}

	resultsB := listResults(t, hB, orgB)
	for _, r := range resultsB {
		if r.PolicyHash == sharedHash {
			if r.PolicyBody != nil {
				t.Fatalf("orgB must not see orgA's policy body (RLS isolation), got %q", *r.PolicyBody)
			}
		}
	}
}
