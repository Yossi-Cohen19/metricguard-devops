package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
)

// Audit batch rank=25 — CreateJiraIssue regression pins.
//
// Three concerns:
//   1. Jira not configured → 503 with the configuration-help message.
//      (FindingsHandler reaches into h.jira.Enabled(); we pass a client
//       with empty creds so Enabled() returns false.)
//   2. G1-08 host-mask contract: when the upstream Jira server responds
//      with a body containing the customer's atlassian.net host (or any
//      auth-state string), the FindingsHandler must NOT echo it. The
//      response body is a fixed message; the upstream error stays in
//      h.log.
//   3. Audit batch rank=10 (commit 2341e0992) empty-key guard against
//      a concurrent CreateJiraIssue race. Two goroutines see an empty
//      jira_issue_key, both create a Jira ticket, both attempt the
//      UPDATE — exactly one persists, the loser gets 409 orphan_jira_issue
//      logged + returned.
//   4. Pre-seeded jira_issue_key → 409 with the existing key.
//   5. Success → 201 + key persisted on the finding row.
//
// Skipped unless MG_TEST_DB_DSN is set.

// fakeJiraServer returns an httptest.Server that responds to
// POST /rest/api/3/issue with one of:
//   - status 200, body {"key": <returnedKey>}  if returnedKey != ""
//   - status / body provided in errStatus / errBody otherwise
type fakeJiraServer struct {
	server      *httptest.Server
	mu          sync.Mutex
	calls       int
	returnedKey string
	errStatus   int
	errBody     string
}

func newFakeJira(t *testing.T, returnedKey string, errStatus int, errBody string) *fakeJiraServer {
	t.Helper()
	f := &fakeJiraServer{returnedKey: returnedKey, errStatus: errStatus, errBody: errBody}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.calls++
		key := f.returnedKey
		es := f.errStatus
		eb := f.errBody
		f.mu.Unlock()
		if r.Method != http.MethodPost || !strings.HasSuffix(r.URL.Path, "/rest/api/3/issue") {
			http.Error(w, "unexpected", http.StatusNotFound)
			return
		}
		if key != "" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"key":"` + key + `"}`))
			return
		}
		if es == 0 {
			es = http.StatusInternalServerError
		}
		w.WriteHeader(es)
		_, _ = w.Write([]byte(eb))
	}))
	t.Cleanup(func() { f.server.Close() })
	return f
}

func (f *fakeJiraServer) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func (f *fakeJiraServer) jiraClient() *integration.JiraClient {
	return integration.NewJiraClient(f.server.URL, "ops@example.com", "tok_test", "MG")
}

func seedFindingForJira(t *testing.T, pool *pgxpool.Pool, org, repo, jiraKey string) string {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	reportID := uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, org, repo,
	); err != nil {
		t.Fatalf("seed sarif: %v", err)
	}
	id := uuid.NewString()
	if _, err := pool.Exec(ctx,
		`INSERT INTO findings (id, report_id, org_id, rule_id, severity, message, repository,
		                       file_path, status, jira_issue_key)
		 VALUES ($1, $2, $3, 'MG-GO-067', 'critical', 'seeded', $4, 'svc/h.go', 'open', NULLIF($5,''))`,
		id, reportID, org, repo, jiraKey,
	); err != nil {
		t.Fatalf("seed finding: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM findings WHERE id = $1`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1`, reportID)
	})
	return id
}

func postCreateJira(t *testing.T, h *FindingsHandler, org, findingID string) *httptest.ResponseRecorder {
	t.Helper()
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("id", findingID)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/findings/"+findingID+"/jira", nil)
	req = req.WithContext(context.WithValue(
		context.WithValue(req.Context(), chi.RouteCtxKey, rctx),
		orgIDKey, org,
	))
	rec := httptest.NewRecorder()
	h.CreateJiraIssue(rec, req)
	return rec
}

func TestFindingsJira_NotEnabledReturns503(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	// Pass empty creds so JiraClient.Enabled() returns false.
	disabled := integration.NewJiraClient("", "", "", "")
	h := NewFindingsHandler(pool, quietLogger(), disabled)
	const org = "org_jira_disabled"
	id := seedFindingForJira(t, pool, org, "acme/payments", "")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	rec := postCreateJira(t, h, org, id)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("not-enabled: got %d want 503 (body: %s)", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "not configured") {
		t.Fatalf("expected 'not configured' in body, got: %s", rec.Body.String())
	}
}

// G1-08 pin — the upstream Jira error MUST NOT echo through to the caller's
// response body. The fake server returns a 401 with a body containing a
// customer atlassian.net host string. Handler should respond with the fixed
// "Jira API call failed — check integration settings" message; absolutely no
// host substring, no "401", no "Unauthorized" in the response body.
func TestFindingsJira_UpstreamErrorIsHostMasked(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	fake := newFakeJira(t, "", http.StatusUnauthorized,
		`{"errorMessages":["401 Unauthorized at https://foo.atlassian.net/rest/api/3/issue"]}`)
	h := NewFindingsHandler(pool, quietLogger(), fake.jiraClient())
	const org = "org_jira_host_mask"
	id := seedFindingForJira(t, pool, org, "acme/payments", "")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	rec := postCreateJira(t, h, org, id)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("upstream error: got %d want 502 (body: %s)", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	for _, banned := range []string{"foo.atlassian.net", "atlassian.net", "401", "Unauthorized"} {
		if strings.Contains(body, banned) {
			t.Fatalf("G1-08 leak: %q present in response body: %s", banned, body)
		}
	}
	if !strings.Contains(body, "Jira API call failed") {
		t.Fatalf("expected fixed message, got: %s", body)
	}
}

func TestFindingsJira_PreSeededKeyReturns409(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	fake := newFakeJira(t, "NEW-999", 0, "")
	h := NewFindingsHandler(pool, quietLogger(), fake.jiraClient())
	const org = "org_jira_preseeded"
	id := seedFindingForJira(t, pool, org, "acme/payments", "PROJ-123")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })
	var seededKey string
	if err := pool.QueryRow(context.Background(),
		`SELECT jira_issue_key FROM findings WHERE id = $1`, id,
	).Scan(&seededKey); err != nil {
		t.Fatalf("read seeded jira_issue_key: %v", err)
	}
	if seededKey != "PROJ-123" {
		t.Fatalf("seeded jira_issue_key: got %q want PROJ-123", seededKey)
	}

	rec := postCreateJira(t, h, org, id)
	if rec.Code != http.StatusConflict {
		t.Fatalf("pre-seeded key: got %d want 409 (body: %s)", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "PROJ-123") {
		t.Fatalf("expected existing key in response, got: %s", rec.Body.String())
	}
	if fake.callCount() != 0 {
		t.Fatalf("Jira API was called despite pre-seeded key (calls=%d)", fake.callCount())
	}
}

func TestFindingsJira_SuccessPersistsKey(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()
	fake := newFakeJira(t, "MG-42", 0, "")
	h := NewFindingsHandler(pool, quietLogger(), fake.jiraClient())
	const org = "org_jira_success"
	id := seedFindingForJira(t, pool, org, "acme/payments", "")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })
	var seededNull bool
	if err := pool.QueryRow(context.Background(),
		`SELECT jira_issue_key IS NULL FROM findings WHERE id = $1`, id,
	).Scan(&seededNull); err != nil {
		t.Fatalf("read NULL jira_issue_key state: %v", err)
	}
	if !seededNull {
		t.Fatal("success fixture must exercise a NULL jira_issue_key")
	}

	rec := postCreateJira(t, h, org, id)
	if rec.Code != http.StatusCreated {
		t.Fatalf("success: got %d want 201 (body: %s)", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	if body["jira_issue_key"] != "MG-42" {
		t.Fatalf("body key: got %q want MG-42", body["jira_issue_key"])
	}

	var stored string
	if err := pool.QueryRow(context.Background(),
		`SELECT jira_issue_key FROM findings WHERE id = $1`, id,
	).Scan(&stored); err != nil {
		t.Fatalf("read jira_issue_key: %v", err)
	}
	if stored != "MG-42" {
		t.Fatalf("persisted key: got %q want MG-42", stored)
	}
}

// Pin for audit batch rank=10 (commit 2341e0992). Two concurrent
// CreateJiraIssue calls against the same empty-keyed finding: BOTH hit
// Jira (the empty-key check at handler L394 is non-atomic), but the
// UPDATE's NULL-or-empty jira_issue_key predicate lets exactly
// one win. The loser returns 409 with orphan_jira_issue in the body
// (the operator must reconcile the orphan ticket in Jira manually).
func TestFindingsJira_ConcurrentRaceLetsOneWin(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()

	// Each call to the fake returns a different key so we can tell the
	// winner from the loser in the assertions.
	keyCounter := 0
	var keyMu sync.Mutex
	bothRequestsArrived := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		keyMu.Lock()
		keyCounter++
		key := "RACE-" + uuid.NewString()[:8]
		if keyCounter == 2 {
			close(bothRequestsArrived)
		}
		keyMu.Unlock()
		// Hold the first Jira response until both handlers have completed their
		// empty-key SELECT and reached Jira. This deterministically exercises the
		// guarded UPDATE race instead of sometimes taking the equally-valid early
		// 409 path after the first request has already persisted its key.
		select {
		case <-bothRequestsArrived:
		case <-time.After(3 * time.Second):
			http.Error(w, "second Jira request did not arrive", http.StatusGatewayTimeout)
			return
		}
		_ = r
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"key":"` + key + `"}`))
	}))
	defer srv.Close()
	jira := integration.NewJiraClient(srv.URL, "ops@example.com", "tok_test", "MG")
	h := NewFindingsHandler(pool, quietLogger(), jira)

	const org = "org_jira_race"
	id := seedFindingForJira(t, pool, org, "acme/payments", "")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM orgs WHERE org_id=$1`, org) })

	var wg sync.WaitGroup
	codes := make([]int, 2)
	bodies := make([]string, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			rec := postCreateJira(t, h, org, id)
			codes[idx] = rec.Code
			bodies[idx] = rec.Body.String()
		}(i)
	}
	wg.Wait()

	wins, losses := 0, 0
	for i, code := range codes {
		switch code {
		case http.StatusCreated:
			wins++
		case http.StatusConflict:
			losses++
			if !strings.Contains(bodies[i], "orphan_jira_issue") {
				t.Fatalf("loser body missing orphan_jira_issue marker: %s", bodies[i])
			}
		default:
			t.Fatalf("unexpected status %d on call %d (body: %s)", code, i, bodies[i])
		}
	}
	if wins != 1 || losses != 1 {
		t.Fatalf("race outcomes: wins=%d losses=%d (want 1/1)", wins, losses)
	}

	// Both calls hit Jira (rank=10 acknowledges the API-side dedup gap).
	keyMu.Lock()
	totalCalls := keyCounter
	keyMu.Unlock()
	if totalCalls != 2 {
		t.Fatalf("Jira call count: got %d want 2 (rank=10 expectation: both call, one wins UPDATE)", totalCalls)
	}
}
