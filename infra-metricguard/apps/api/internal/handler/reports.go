package handler

import (
	"context"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/metricguard/api/internal/model"
)

const recentReportsLimit = 10

var (
	safeRepositoryPart = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)
	safeCommitSHA      = regexp.MustCompile(`^[a-fA-F0-9]{7,64}$`)
	safeBranch         = regexp.MustCompile(`^[A-Za-z0-9._/-]{1,128}$`)
)

// RecentReports returns a bounded customer-safe upload history for the
// authenticated organization.
// GET /api/v1/findings/recent-reports
func (h *FindingsHandler) RecentReports(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeError(w, http.StatusUnauthorized, "authorization_required", "A valid organization license is required.")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx,
		`SELECT r.id::text, r.repository, r.commit_sha, r.branch, r.created_at,
		        r.parse_state, COUNT(f.id)::int
		 FROM sarif_reports r
		 LEFT JOIN findings f
		   ON f.report_id = r.id AND f.org_id = r.org_id
		 WHERE r.org_id = $1
		 GROUP BY r.id, r.repository, r.commit_sha, r.branch, r.created_at, r.parse_state
		 ORDER BY r.created_at DESC, r.id DESC
		 LIMIT $2`,
		orgID, recentReportsLimit,
	)
	if err != nil {
		h.log.Error("failed to query recent reports", "error", err, "org_id", orgID)
		writeError(w, http.StatusServiceUnavailable, "reports_unavailable", "Recent uploads are temporarily unavailable.")
		return
	}
	defer rows.Close()

	reports := make([]model.RecentReportSummary, 0, recentReportsLimit)
	for rows.Next() {
		var report model.RecentReportSummary
		var rawRepository, rawCommit, rawBranch string
		if err := rows.Scan(
			&report.ID, &rawRepository, &rawCommit, &rawBranch, &report.ReceivedAt,
			&report.ParseState, &report.FindingCount,
		); err != nil {
			h.log.Error("failed to scan recent report", "error", err, "org_id", orgID)
			writeError(w, http.StatusServiceUnavailable, "reports_unavailable", "Recent uploads are temporarily unavailable.")
			return
		}

		report.Repository = safeRepositoryDisplay(rawRepository)
		report.CommitSHA = safeCommitDisplay(rawCommit)
		report.Branch = safeBranchDisplay(rawBranch)
		report.ParseState = consistentReportParseState(report.ParseState, report.FindingCount)
		reports = append(reports, report)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("recent reports stream interrupted", "error", err, "org_id", orgID)
		writeError(w, http.StatusServiceUnavailable, "reports_unavailable", "Recent uploads are temporarily unavailable.")
		return
	}

	writeJSON(w, http.StatusOK, model.RecentReportsResponse{Reports: reports})
}

func consistentReportParseState(state model.ReportParseState, findingCount int) model.ReportParseState {
	switch state {
	case model.ReportParseStateClean:
		if findingCount == 0 {
			return state
		}
	case model.ReportParseStateFindings:
		if findingCount > 0 {
			return state
		}
	case model.ReportParseStateNeedsAttention:
		return state
	}
	return model.ReportParseStateNeedsAttention
}

func safeRepositoryDisplay(raw string) string {
	value := strings.TrimSpace(raw)
	if value == "" || strings.EqualFold(value, "redacted") {
		return ""
	}

	path := value
	if parsed, err := url.Parse(value); err == nil && parsed.Scheme != "" {
		path = parsed.Path
	} else if at := strings.Index(value, "@"); at >= 0 {
		if colon := strings.Index(value[at+1:], ":"); colon >= 0 {
			path = value[at+1+colon+1:]
		}
	}
	path = strings.Trim(strings.TrimSuffix(path, ".git"), "/")
	parts := strings.Split(path, "/")
	if len(parts) > 2 {
		parts = parts[len(parts)-2:]
	}
	if len(parts) == 0 {
		return ""
	}
	for _, part := range parts {
		if !safeRepositoryPart.MatchString(part) {
			return ""
		}
	}
	return strings.Join(parts, "/")
}

func safeCommitDisplay(raw string) string {
	value := strings.TrimSpace(raw)
	if !safeCommitSHA.MatchString(value) {
		return ""
	}
	return strings.ToLower(value)
}

func safeBranchDisplay(raw string) string {
	value := strings.TrimSpace(raw)
	if !safeBranch.MatchString(value) || strings.Contains(value, "..") {
		return ""
	}
	return value
}
