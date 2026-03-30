package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/model"
	"github.com/metricguard/api/internal/parser"
)

// SARIFHandler handles SARIF report ingestion from the CLI.
type SARIFHandler struct {
	db       *pgxpool.Pool
	log      *slog.Logger
	notifier *integration.Notifier
	parser   *parser.SARIFParser
}

// NewSARIFHandler creates a new SARIFHandler.
func NewSARIFHandler(db *pgxpool.Pool, log *slog.Logger, notifier *integration.Notifier) *SARIFHandler {
	return &SARIFHandler{
		db:       db,
		log:      log,
		notifier: notifier,
		parser:   parser.NewSARIFParser(db, log),
	}
}

// Upload receives a SARIF report and stores it.
// If the org has Jira auto-create enabled, critical findings trigger Jira issue creation.
// POST /api/v1/sarif/upload
func (h *SARIFHandler) Upload(w http.ResponseWriter, r *http.Request) {
	// PRO/Enterprise: 50MB limit. Free tier: 10MB.
	maxBytes := int64(10 << 20)
	if tier, _ := r.Context().Value(contextKey("tier")).(string); tier == "pro" || tier == "enterprise" {
		maxBytes = 50 << 20
	}

	var req model.SARIFUploadRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBytes)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "invalid request body or payload too large",
		})
		return
	}

	if req.Repository == "" || req.Report == nil {
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "repository and report fields are required",
		})
		return
	}

	rawReport, err := json.Marshal(req.Report)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "failed to serialize report",
		})
		return
	}

	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, model.SARIFUploadResponse{
			Message: "organization context required",
		})
		return
	}

	reportID := uuid.New().String()

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	_, err = h.db.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, commit_sha, branch, tool_name, raw_report, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		reportID, orgID, req.Repository, req.CommitSHA, req.Branch, req.ToolName, rawReport, time.Now().UTC(),
	)
	if err != nil {
		h.log.Error("failed to store SARIF report", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, model.SARIFUploadResponse{
			Message: "failed to store report",
		})
		return
	}

	h.log.Info("SARIF report stored", "id", reportID, "org_id", orgID, "repo", req.Repository)

	// Parse SARIF → extract findings into the findings table
	parseCtx, parseCancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer parseCancel()

	parseResult, parseErr := h.parser.Parse(parseCtx, reportID, orgID, req.Repository, rawReport)
	if parseErr != nil {
		h.log.Error("failed to parse SARIF findings", "error", parseErr, "report_id", reportID)
		// Report is stored but findings extraction failed — return partial success
		writeJSON(w, http.StatusCreated, model.SARIFUploadResponse{
			ID:      reportID,
			Message: "report stored but finding extraction failed: " + parseErr.Error(),
		})
		return
	}

	h.log.Info("SARIF findings extracted",
		"report_id", reportID,
		"findings", parseResult.FindingsInserted,
		"suppressed", parseResult.Suppressed,
		"teams", parseResult.TeamsUpserted,
	)

	// Increment scan_count on the license
	if _, err := h.db.Exec(ctx, `UPDATE licenses SET scan_count = scan_count + 1 WHERE org_id = $1 AND active = true`, orgID); err != nil {
		h.log.Error("failed to increment scan count", "error", err, "org_id", orgID)
	}

	// Auto-create Jira issues for critical findings if the org has it enabled
	if h.notifier != nil && parseResult.FindingsInserted > 0 && IsAutoCreateEnabled(h.db, ctx, orgID) {
		go h.autoCreateJiraForCriticals(orgID, reportID, req.Repository)
	}

	// Scan summary alert: notify Slack/Jira if critical findings exist or cost > 0
	if h.notifier != nil && (parseResult.CriticalCount > 0 || parseResult.TotalCost > 0) {
		summary := integration.ScanSummary{
			Repository:    req.Repository,
			TotalFindings: parseResult.FindingsInserted,
			CriticalCount: parseResult.CriticalCount,
			TotalCostUSD:  parseResult.TotalCost,
			DashboardURL:  "https://dashboard.metricguard.io/overview",
		}
		go h.notifier.NotifyScanSummary(summary)
	}

	writeJSON(w, http.StatusCreated, model.SARIFUploadResponse{
		ID:      reportID,
		Message: fmt.Sprintf("report stored, %d findings extracted (%d suppressed)", parseResult.FindingsInserted, parseResult.Suppressed),
	})
}

// autoCreateJiraForCriticals queries critical findings for a report and dispatches Jira tickets.
func (h *SARIFHandler) autoCreateJiraForCriticals(orgID, reportID, repository string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx,
		`SELECT id, rule_id, severity, message, file_path
		 FROM findings
		 WHERE report_id = $1 AND org_id = $2 AND severity = 'critical' AND jira_issue_key = ''`,
		reportID, orgID,
	)
	if err != nil {
		h.log.Error("failed to query critical findings for auto-jira", "error", err)
		return
	}
	defer rows.Close()

	for rows.Next() {
		var id, ruleID, severity, message, filePath string
		if err := rows.Scan(&id, &ruleID, &severity, &message, &filePath); err != nil {
			continue
		}

		h.notifier.NotifyCritical(integration.CriticalFinding{
			RuleID:     ruleID,
			Severity:   severity,
			Repository: repository,
			FilePath:   filePath,
			Message:    message,
		})
	}
	if err := rows.Err(); err != nil {
		h.log.Error("rows iteration error in autoCreateJiraForCriticals", "error", err)
	}
}
