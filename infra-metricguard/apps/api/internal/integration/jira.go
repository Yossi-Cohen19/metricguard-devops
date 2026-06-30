package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// JiraClient creates issues in Jira when critical findings are detected.
type JiraClient struct {
	baseURL    string
	email      string
	token      string
	projectKey string
	client     *http.Client
}

// NewJiraClient creates a new JiraClient.
func NewJiraClient(baseURL, email, token, projectKey string) *JiraClient {
	return &JiraClient{
		baseURL:    strings.TrimRight(baseURL, "/"),
		email:      email,
		token:      token,
		projectKey: projectKey,
		client:     &http.Client{Timeout: 10 * time.Second},
	}
}

// Enabled returns true if the Jira integration is configured.
func (j *JiraClient) Enabled() bool {
	return j.baseURL != "" && j.email != "" && j.token != ""
}

// CriticalFinding holds the data needed to create a Jira issue.
type CriticalFinding struct {
	RuleID     string
	Severity   string
	Repository string
	FilePath   string
	Message    string
}

// CreateIssue creates a Jira issue for a critical finding. We try issue-type
// "Task" first (universally available in modern Jira projects). If the project
// only exposes "Bug", we retry once with that. We deliberately omit the
// `priority` field — it's optional in Jira's REST API and frequently absent
// from project create-screens, where setting it returns 400.
func (j *JiraClient) CreateIssue(finding CriticalFinding) (string, error) {
	var lastStatus int
	var lastBody string
	var lastType string
	for _, issueType := range []string{"Task", "Bug"} {
		key, status, body, err := j.createIssueAttempt(finding, issueType)
		if err == nil {
			return key, nil
		}
		lastStatus, lastBody, lastType = status, body, issueType
		// Only retry on 400 — auth (401/403) or 404 won't fix on retry.
		if status != 400 {
			return "", fmt.Errorf("jira create failed (issuetype=%s, status=%d): %s",
				issueType, status, truncate(body, 600))
		}
	}
	return "", fmt.Errorf("jira create failed after retry (last issuetype=%s, status=%d): %s",
		lastType, lastStatus, truncate(lastBody, 600))
}

func (j *JiraClient) createIssueAttempt(finding CriticalFinding, issueType string) (key string, status int, body string, err error) {
	payload := map[string]any{
		"fields": map[string]any{
			"project": map[string]string{
				"key": j.projectKey,
			},
			"summary": fmt.Sprintf("[MetricGuard] %s: %s in %s", finding.Severity, finding.RuleID, finding.Repository),
			"description": map[string]any{
				"type":    "doc",
				"version": 1,
				"content": []any{
					map[string]any{
						"type": "paragraph",
						"content": []any{
							map[string]any{
								"type": "text",
								"text": fmt.Sprintf("MetricGuard detected a %s cardinality risk.\n\nRule: %s\nRepository: %s\nFile: %s\n\n%s",
									finding.Severity, finding.RuleID, finding.Repository, finding.FilePath, finding.Message),
							},
						},
					},
				},
			},
			"issuetype": map[string]string{
				"name": issueType,
			},
			"labels": []string{"metricguard", "cardinality-risk", "auto-created"},
		},
	}

	reqBody, mErr := json.Marshal(payload)
	if mErr != nil {
		return "", 0, "", fmt.Errorf("marshal jira payload: %w", mErr)
	}

	req, rErr := http.NewRequest(http.MethodPost,
		fmt.Sprintf("%s/rest/api/3/issue", j.baseURL), bytes.NewReader(reqBody))
	if rErr != nil {
		return "", 0, "", fmt.Errorf("create jira request: %w", rErr)
	}
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(j.email, j.token)

	resp, dErr := j.client.Do(req)
	if dErr != nil {
		return "", 0, "", fmt.Errorf("jira API call: %w", dErr)
	}
	defer resp.Body.Close()

	respBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 400 {
		return "", resp.StatusCode, string(respBytes), fmt.Errorf("jira API error: status %d", resp.StatusCode)
	}

	var result struct {
		Key string `json:"key"`
	}
	if uErr := json.Unmarshal(respBytes, &result); uErr != nil {
		return "", resp.StatusCode, string(respBytes), fmt.Errorf("decode jira response: %w", uErr)
	}
	return result.Key, resp.StatusCode, string(respBytes), nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

// CreateEpic creates a Jira epic and returns its key. Used by the Sprint
// Planner bulk-ship flow (audit batch rank=11) — one epic groups all
// child issues from a single Sprint Planner selection.
//
// `description` is rendered as a single Atlassian Document Format paragraph.
// Empty strings are accepted (Jira will accept an empty doc-format body).
func (j *JiraClient) CreateEpic(summary, description string) (string, error) {
	payload := map[string]any{
		"fields": map[string]any{
			"project": map[string]string{
				"key": j.projectKey,
			},
			"summary": summary,
			"description": map[string]any{
				"type":    "doc",
				"version": 1,
				"content": []any{
					map[string]any{
						"type": "paragraph",
						"content": []any{
							map[string]any{
								"type": "text",
								"text": description,
							},
						},
					},
				},
			},
			"issuetype": map[string]string{
				"name": "Epic",
			},
			"labels": []string{"metricguard", "cardinality-risk", "auto-created"},
		},
	}
	return j.postIssuePayload(payload, "Epic")
}

// CreateIssueOfType creates a single Jira issue of the given type, optionally
// linked to a parent epic via the modern `parent` field (Jira next-gen /
// team-managed). Audit batch rank=11 uses this to create child issues under
// a Sprint Planner epic.
//
// Unlike CreateIssue, this does NOT retry across types — the caller picks
// the issue type explicitly. Errors carry the Jira response body truncated to
// 600 bytes; the handler is responsible for masking it before returning to
// the client (G1-08 contract — see handler/findings.go CreateJiraIssue).
func (j *JiraClient) CreateIssueOfType(finding CriticalFinding, issueType, epicKey string) (string, error) {
	fields := map[string]any{
		"project": map[string]string{
			"key": j.projectKey,
		},
		"summary": fmt.Sprintf("[MetricGuard] %s: %s in %s", finding.Severity, finding.RuleID, finding.Repository),
		"description": map[string]any{
			"type":    "doc",
			"version": 1,
			"content": []any{
				map[string]any{
					"type": "paragraph",
					"content": []any{
						map[string]any{
							"type": "text",
							"text": fmt.Sprintf("MetricGuard detected a %s cardinality risk.\n\nRule: %s\nRepository: %s\nFile: %s\n\n%s",
								finding.Severity, finding.RuleID, finding.Repository, finding.FilePath, finding.Message),
						},
					},
				},
			},
		},
		"issuetype": map[string]string{
			"name": issueType,
		},
		"labels": []string{"metricguard", "cardinality-risk", "auto-created"},
	}
	if epicKey != "" {
		// Modern Jira (next-gen / team-managed): `parent` links the child to the epic.
		// Classic projects may need customfield_10014 (Epic Link) instead — we surface
		// the API error rather than guessing the layout.
		fields["parent"] = map[string]string{"key": epicKey}
	}
	payload := map[string]any{"fields": fields}
	return j.postIssuePayload(payload, issueType)
}

// postIssuePayload sends a fully-formed Jira create-issue payload and returns
// the new issue key. Used by both CreateEpic and CreateIssueOfType; the
// existing CreateIssue path retains its own attempt loop for Task→Bug retry.
func (j *JiraClient) postIssuePayload(payload map[string]any, issueType string) (string, error) {
	reqBody, mErr := json.Marshal(payload)
	if mErr != nil {
		return "", fmt.Errorf("marshal jira payload: %w", mErr)
	}
	req, rErr := http.NewRequest(http.MethodPost,
		fmt.Sprintf("%s/rest/api/3/issue", j.baseURL), bytes.NewReader(reqBody))
	if rErr != nil {
		return "", fmt.Errorf("create jira request: %w", rErr)
	}
	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(j.email, j.token)
	resp, dErr := j.client.Do(req)
	if dErr != nil {
		return "", fmt.Errorf("jira API call: %w", dErr)
	}
	defer resp.Body.Close()
	respBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("jira create failed (issuetype=%s, status=%d): %s",
			issueType, resp.StatusCode, truncate(string(respBytes), 600))
	}
	var result struct {
		Key string `json:"key"`
	}
	if uErr := json.Unmarshal(respBytes, &result); uErr != nil {
		return "", fmt.Errorf("decode jira response: %w", uErr)
	}
	return result.Key, nil
}
