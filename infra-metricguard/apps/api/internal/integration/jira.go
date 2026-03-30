package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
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
		baseURL:    baseURL,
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

// CreateIssue creates a Jira issue for a critical finding.
func (j *JiraClient) CreateIssue(finding CriticalFinding) (string, error) {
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
				"name": "Bug",
			},
			"priority": map[string]string{
				"name": "Highest",
			},
			"labels": []string{"metricguard", "cardinality-risk", "auto-created"},
		},
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("marshal jira payload: %w", err)
	}

	req, err := http.NewRequest(http.MethodPost,
		fmt.Sprintf("%s/rest/api/3/issue", j.baseURL), bytes.NewReader(body))
	if err != nil {
		return "", fmt.Errorf("create jira request: %w", err)
	}

	req.Header.Set("Content-Type", "application/json")
	req.SetBasicAuth(j.email, j.token)

	resp, err := j.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("jira API call: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("jira API error: status %d", resp.StatusCode)
	}

	var result struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return "", fmt.Errorf("decode jira response: %w", err)
	}

	return result.Key, nil
}
