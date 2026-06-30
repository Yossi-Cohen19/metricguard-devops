package integration

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Audit batch rank=51 (R934-followup infra-metricguard audit, MEDIUM).
// Unit tests for JiraClient.CreateIssue via httptest. Cover Basic auth +
// JSON body shape, Task→Bug retry on 400, no-retry on 401/403/404, and
// happy-path key extraction.

func sampleFinding() CriticalFinding {
	return CriticalFinding{
		RuleID:     "MG-GO-SSA-PARAM",
		Severity:   "critical",
		Repository: "metricguard/widgets",
		FilePath:   "internal/handler/http.go",
		Message:    "dynamic label from request param",
	}
}

func TestJira_CreateIssue_BasicAuthAndPayloadShape(t *testing.T) {
	var sawAuth string
	var sawContentType string
	var bodyJSON map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawAuth = r.Header.Get("Authorization")
		sawContentType = r.Header.Get("Content-Type")
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &bodyJSON)
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"key":"MG-101"}`))
	}))
	defer srv.Close()

	c := NewJiraClient(srv.URL, "user@example.com", "token123", "MG")
	key, err := c.CreateIssue(sampleFinding())
	if err != nil {
		t.Fatalf("CreateIssue: %v", err)
	}
	if key != "MG-101" {
		t.Fatalf("returned key = %q, want MG-101", key)
	}
	if !strings.HasPrefix(sawAuth, "Basic ") {
		t.Errorf("Authorization header = %q, want Basic ...", sawAuth)
	}
	if sawContentType != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", sawContentType)
	}
	fields, _ := bodyJSON["fields"].(map[string]any)
	if fields == nil {
		t.Fatalf("payload missing fields: %v", bodyJSON)
	}
	if proj, _ := fields["project"].(map[string]any); proj == nil || proj["key"] != "MG" {
		t.Errorf("project.key = %v, want MG", proj)
	}
	if it, _ := fields["issuetype"].(map[string]any); it == nil || it["name"] != "Task" {
		t.Errorf("first attempt should use issuetype=Task, got %v", it)
	}
}

func TestJira_CreateIssue_TrimsTrailingBaseURLSlash(t *testing.T) {
	var sawPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sawPath = r.URL.Path
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"key":"MG-102"}`))
	}))
	defer srv.Close()

	c := NewJiraClient(srv.URL+"///", "user@example.com", "token123", "MG")
	key, err := c.CreateIssue(sampleFinding())
	if err != nil {
		t.Fatalf("CreateIssue: %v", err)
	}
	if key != "MG-102" {
		t.Fatalf("returned key = %q, want MG-102", key)
	}
	if sawPath != "/rest/api/3/issue" {
		t.Fatalf("request path = %q, want /rest/api/3/issue", sawPath)
	}
}

func TestJira_CreateIssue_RetriesTaskToBugOn400(t *testing.T) {
	var attempts int32
	var lastIssueType atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&attempts, 1)
		b, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(b, &body)
		fields, _ := body["fields"].(map[string]any)
		it, _ := fields["issuetype"].(map[string]any)
		issueType, _ := it["name"].(string)
		lastIssueType.Store(issueType)
		if n == 1 {
			http.Error(w, "issuetype Task not allowed", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"key":"MG-9"}`))
	}))
	defer srv.Close()

	c := NewJiraClient(srv.URL, "u", "t", "MG")
	key, err := c.CreateIssue(sampleFinding())
	if err != nil {
		t.Fatalf("CreateIssue: %v", err)
	}
	if key != "MG-9" {
		t.Fatalf("returned key = %q, want MG-9", key)
	}
	if got := atomic.LoadInt32(&attempts); got != 2 {
		t.Fatalf("expected 2 attempts (Task→Bug retry), got %d", got)
	}
	if lt, _ := lastIssueType.Load().(string); lt != "Bug" {
		t.Errorf("second-attempt issuetype = %q, want Bug", lt)
	}
}

func TestJira_CreateIssue_NoRetryOn401_403_404(t *testing.T) {
	for _, code := range []int{401, 403, 404} {
		t.Run(http.StatusText(code), func(t *testing.T) {
			var attempts int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				atomic.AddInt32(&attempts, 1)
				http.Error(w, "denied", code)
			}))
			defer srv.Close()

			c := NewJiraClient(srv.URL, "u", "t", "MG")
			_, err := c.CreateIssue(sampleFinding())
			if err == nil {
				t.Fatalf("expected error on %d, got nil", code)
			}
			if got := atomic.LoadInt32(&attempts); got != 1 {
				t.Fatalf("expected 1 attempt (no retry on %d), got %d", code, got)
			}
		})
	}
}
