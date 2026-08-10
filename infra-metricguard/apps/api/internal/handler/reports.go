package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/metricguard/api/internal/model"
)

const recentReportsLimit = 10

const (
	recentReportMemoryModuleLimit  = 64
	recentReportScanHealthMaxBytes = 1 << 20
)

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
		        r.parse_state, COUNT(f.id)::int,
		        CASE
		          WHEN pg_column_size(r.raw_report #> '{runs,0,properties,metricguard,scan_health}') <= $3
		          THEN r.raw_report #> '{runs,0,properties,metricguard,scan_health}'
		          ELSE NULL
		        END
		 FROM sarif_reports r
		 LEFT JOIN findings f
		   ON f.report_id = r.id AND f.org_id = r.org_id
		 WHERE r.org_id = $1
		 GROUP BY r.id, r.repository, r.commit_sha, r.branch, r.created_at, r.parse_state
		 ORDER BY r.created_at DESC, r.id DESC
		 LIMIT $2`,
		orgID, recentReportsLimit, recentReportScanHealthMaxBytes,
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
		var rawScanHealth []byte
		if err := rows.Scan(
			&report.ID, &rawRepository, &rawCommit, &rawBranch, &report.ReceivedAt,
			&report.ParseState, &report.FindingCount, &rawScanHealth,
		); err != nil {
			h.log.Error("failed to scan recent report", "error", err, "org_id", orgID)
			writeError(w, http.StatusServiceUnavailable, "reports_unavailable", "Recent uploads are temporarily unavailable.")
			return
		}

		report.Repository = safeRepositoryDisplay(rawRepository)
		report.CommitSHA = safeCommitDisplay(rawCommit)
		report.Branch = safeBranchDisplay(rawBranch)
		report.ParseState = consistentReportParseState(report.ParseState, report.FindingCount)
		report.ScanHealth = recentReportScanHealth(rawScanHealth)
		reports = append(reports, report)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("recent reports stream interrupted", "error", err, "org_id", orgID)
		writeError(w, http.StatusServiceUnavailable, "reports_unavailable", "Recent uploads are temporarily unavailable.")
		return
	}

	writeJSON(w, http.StatusOK, model.RecentReportsResponse{Reports: reports})
}

type rawRecentReportScanHealth struct {
	CoverageDegraded     bool                                 `json:"coverage_degraded"`
	MemoryLimitedModules []rawRecentReportMemoryLimitedModule `json:"memory_limited_modules"`
}

type rawRecentReportMemoryLimitedModule struct {
	Module                 string `json:"module"`
	PackagesCompleted      *int   `json:"packages_completed"`
	PackagesTotal          *int   `json:"packages_total"`
	MemoryLimitMB          *int   `json:"memory_limit_mb"`
	MemoryPeakRSSMB        *int   `json:"memory_peak_rss_mb"`
	MemoryPartitionBatches *int   `json:"memory_partition_batches"`
	Message                string `json:"message"`
}

// recentReportScanHealth validates and projects the scanner-owned SARIF run
// property. Untrusted or legacy uploads fail closed to "unavailable" (field
// omitted); they never manufacture a healthy receipt and never alter the
// independent finding-extraction ParseState.
func recentReportScanHealth(raw []byte) *model.RecentReportScanHealth {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var receipt rawRecentReportScanHealth
	if err := json.Unmarshal(raw, &receipt); err != nil || !receipt.CoverageDegraded {
		return nil
	}

	modules := make([]model.RecentReportMemoryLimitedModule, 0)
	type moduleKey struct {
		module, message  string
		completed, total int
	}
	seen := make(map[moduleKey]struct{})
	for _, component := range receipt.MemoryLimitedModules {
		if len(modules) >= recentReportMemoryModuleLimit {
			break
		}
		if component.PackagesCompleted == nil || component.PackagesTotal == nil ||
			component.MemoryLimitMB == nil || *component.MemoryLimitMB < 32 ||
			component.MemoryPeakRSSMB == nil || *component.MemoryPeakRSSMB < 0 ||
			component.MemoryPartitionBatches == nil ||
			*component.MemoryPartitionBatches <= 0 ||
			!safeCoverageModule(component.Module) {
			continue
		}
		completed := *component.PackagesCompleted
		total := *component.PackagesTotal
		message := "SSA coverage partial on module " + component.Module + ": " +
			strconv.Itoa(completed) + " of " + strconv.Itoa(total) +
			" packages, reason: memory limit"
		if completed < 0 || total <= 0 || completed > total ||
			component.Message != message {
			continue
		}
		key := moduleKey{component.Module, message, completed, total}
		if _, duplicate := seen[key]; duplicate {
			continue
		}
		seen[key] = struct{}{}
		modules = append(modules, model.RecentReportMemoryLimitedModule{
			Module:            component.Module,
			PackagesCompleted: completed,
			PackagesTotal:     total,
			Message:           message,
		})
	}
	if len(modules) == 0 {
		return nil
	}
	return &model.RecentReportScanHealth{
		CoverageDegraded:     true,
		MemoryLimitedModules: modules,
	}
}

func safeCoverageModule(value string) bool {
	if value == "" || value != strings.TrimSpace(value) || len(value) > 200 ||
		!utf8.ValidString(value) || strings.ContainsAny(value, "/\\") {
		return false
	}
	for _, r := range value {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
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
