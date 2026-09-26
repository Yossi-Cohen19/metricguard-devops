package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"time"

	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/crypto"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/metrics"
	"github.com/metricguard/api/internal/model"
	"github.com/metricguard/api/internal/parser"
)

const maxSARIFUploadJSONDepth = 128

var (
	errUploadIdentityConflict  = errors.New("upload identity conflict")
	errUploadCreditUnavailable = errors.New("upload credit unavailable")
	errUploadOwnershipLost     = errors.New("upload idempotency ownership lost")
)

func isSupportedSARIFUploadMediaType(contentType string) bool {
	if strings.TrimSpace(contentType) == "" {
		return false
	}
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return false
	}
	switch strings.ToLower(mediaType) {
	case "application/json", "application/sarif+json", "application/vnd.sarif+json":
		return true
	default:
		return false
	}
}

func validateJSONDepth(body []byte, maxDepth int) error {
	depth := 0
	inString := false
	escaped := false
	for _, b := range body {
		if inString {
			if escaped {
				escaped = false
				continue
			}
			switch b {
			case '\\':
				escaped = true
			case '"':
				inString = false
			}
			continue
		}

		switch b {
		case '"':
			inString = true
		case '{', '[':
			depth++
			if depth > maxDepth {
				return fmt.Errorf("JSON nesting depth exceeds limit %d", maxDepth)
			}
		case '}', ']':
			if depth > 0 {
				depth--
			}
		}
	}
	return nil
}

// scanErrorMaskPatterns mirror middleware/logmask.go sensitivePatterns
// (they live in a different package; duplicated here to avoid pulling
// middleware → handler imports, which would create a cycle since
// middleware already imports handler). Any new sensitive token added
// to logmask.go must be added here too.
//
// G1-19: scan_errors.error_message is written straight from the
// upstream SDK error string (Stripe, Jira, parser, etc.) and surfaces
// in the /admin/scan-errors dashboard. The slog MaskingHandler does
// not touch values written directly to the DB, so we mask here before
// INSERT.
var scanErrorMaskPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)mg_[a-z][a-z0-9]{1,9}_[a-zA-Z0-9]{12,}`), // license keys
	regexp.MustCompile(`cus_[a-zA-Z0-9]+`),
	regexp.MustCompile(`sk_(live|test)_[a-zA-Z0-9]+`),
	regexp.MustCompile(`whsec_[a-zA-Z0-9/+=]+`), // Codex round-4 R4-6: parity with logmask.go (base64 +/= allowed)
	regexp.MustCompile(`sub_[a-zA-Z0-9]+`),
	// G2-Issue-14: same Stripe object-ID prefixes added to
	// middleware/logmask.go. \w+ spans Stripe's test/live infixes
	// (cs_test_xyz, sub_live_abc). Duplicated here because middleware
	// already imports handler (an import-cycle would land if we
	// shared the regex set). F2 (Sprint 41) owns the eventual
	// consolidation into a shared package.
	regexp.MustCompile(`pi_\w+`),
	regexp.MustCompile(`in_\w+`),
	regexp.MustCompile(`ch_\w+`),
	regexp.MustCompile(`cs_\w+`),
	regexp.MustCompile(`seti_\w+`),
	regexp.MustCompile(`evt_\w+`),
	regexp.MustCompile(`price_\w+`),
	regexp.MustCompile(`prod_\w+`),
	regexp.MustCompile(`pm_\w+`),
	regexp.MustCompile(`card_\w+`),
	// Codex round-3 R3-6: Wave-2.5 live-provider credentials. Upstream
	// SDK error strings can echo back environment-variable settings or
	// request-header dumps that include LCFL credentials. Mask before
	// INSERT into scan_errors.error_message — mirrors logmask.go.
	regexp.MustCompile(`(?i)Authorization['"]?\s*[:=]\s*['"]?(?:Bearer|Basic)\s+[^\s'"]{8,}`),
	regexp.MustCompile(`(?i)X-Scope-OrgID['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),
	regexp.MustCompile(`(?i)SIGNOZ-API-KEY['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),
	regexp.MustCompile(`(?i)(?:MG_MIMIR_TOKEN|MG_MIMIR_TENANT_ID)['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),
	regexp.MustCompile(`(?i)(?:MG_TEMPO_TOKEN|MG_TEMPO_BASIC_AUTH|MG_TEMPO_TENANT_ID)['"]?\s*[:=]\s*['"]?[^\s'"]{4,}`),
	regexp.MustCompile(`(?i)MG_SIGNOZ_API_KEY['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),
	regexp.MustCompile(`(?i)(?:MG_DD_API_KEY|MG_DD_APP_KEY|MG_PROM_TOKEN|MG_PROM_BASIC_AUTH)['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),
	regexp.MustCompile(`(?i)MG_GCP_SA_JSON['"]?\s*[:=]\s*['"]?.{8,}`),
	regexp.MustCompile(`(?i)(?:AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AZURE_CLIENT_SECRET)['"]?\s*[:=]\s*['"]?[^\s'"]{8,}`),
	regexp.MustCompile(`(?i)(?:MG_SCAN_RECEIPT|X-MG-Scan-Receipt)['"]?\s*[:=]\s*['"]?mgr_[a-f0-9]{32,}`),
	regexp.MustCompile(`(?i)mgr_[a-f0-9]{32,}`),
}

func maskScanErrorMessage(s string) string {
	for _, pat := range scanErrorMaskPatterns {
		s = pat.ReplaceAllStringFunc(s, func(match string) string {
			if len(match) > 8 {
				return match[:8] + "***"
			}
			return "***"
		})
	}
	return s
}

// countAtOrAbove totals the findings in a parse result that meet or exceed
// the configured severity threshold. Used to decide whether a per-tenant
// Slack/Jira alert should fire for a scan.
func countAtOrAbove(r *parser.ParseResult, minSeverity string) int {
	if r == nil {
		return 0
	}
	switch minSeverity {
	case "info":
		return r.CriticalCount + r.HighCount + r.MediumCount + r.LowCount + r.InfoCount
	case "low":
		return r.CriticalCount + r.HighCount + r.MediumCount + r.LowCount
	case "medium":
		return r.CriticalCount + r.HighCount + r.MediumCount
	case "high":
		return r.CriticalCount + r.HighCount
	default: // "critical" or unset/unknown
		return r.CriticalCount
	}
}

// SARIFHandler handles SARIF report ingestion from the CLI.
//
// INFRA-004: the highest-risk tenant-write path (report row + extracted
// findings/teams) runs on `scoped`, the RLS-enforced pool, so the database
// enforces tenant isolation even if an app-layer org filter is ever wrong.
// Cross-org / reservation / scan-error / config-read operations stay on the
// master `db` pool (they need BYPASSRLS or run with explicit org filters).
// When the RLS app role is not configured, NewScopedDB makes `scoped` the master
// pool unchanged, so this is inert until migration 020d + the role land.
type SARIFHandler struct {
	db       *pgxpool.Pool
	scoped   DB
	log      *slog.Logger
	notifier *integration.Notifier
	parser   sarifUploadParser
	cr       *crypto.Crypto // envelope crypto for reading per-tenant integration secrets (B-1)
}

type sarifUploadParser interface {
	Parse(
		ctx context.Context, reportID, orgID, repository, branch string, rawReport []byte,
	) (*parser.ParseResult, error)
}

// NewSARIFHandler creates a new SARIFHandler. `db` is the master pool (cross-org
// + reservation paths); `scoped` is the RLS-scoped pool for tenant report/finding
// writes (INFRA-004). Pass the same pool for both to keep prior behavior.
func NewSARIFHandler(db *pgxpool.Pool, scoped DB, log *slog.Logger, notifier *integration.Notifier, cr *crypto.Crypto) *SARIFHandler {
	return &SARIFHandler{
		db:       db,
		scoped:   scoped,
		log:      log,
		notifier: notifier,
		cr:       cr,
		parser:   parser.NewSARIFParser(scoped, log),
	}
}

// Upload receives a SARIF report and stores it.
// If the org has Jira auto-create enabled, critical findings trigger Jira issue creation.
// POST /api/v1/sarif/upload
//
// Credit billing: completed scans arrive with an already-paid upload receipt.
// Standalone uploads without a receipt are charged only at durable storage. A
// stable
// org-scoped idempotency key is finalized with the stored report response so a
// lost response can be replayed without another receipt or charge.
func (h *SARIFHandler) Upload(w http.ResponseWriter, r *http.Request) {
	// Audit batch rank=28 — domain RED counters. tier label is read once
	// here so every exit path uses the same value (Context().Value is
	// constant for the lifetime of the request anyway).
	uploadStart := time.Now()
	tierLabel, _ := r.Context().Value(tierKey).(string)
	if tierLabel == "" {
		tierLabel = "free"
	}
	uploadOutcome := "success"
	defer func() {
		metrics.SARIFUploadTotal.WithLabelValues(tierLabel, uploadOutcome).Inc()
		metrics.SARIFUploadDuration.WithLabelValues(tierLabel).Observe(time.Since(uploadStart).Seconds())
	}()

	reservationID, _ := r.Context().Value(reservationIDKey).(string)
	uploadReceiptID, _ := r.Context().Value(uploadReceiptIDKey).(string)
	meterStandalone, _ := r.Context().Value(uploadMeteredKey).(bool)
	orgID, _ := r.Context().Value(orgIDKey).(string)
	idempotencyKey := strings.TrimSpace(r.Header.Get("X-MG-Idempotency-Key"))
	idempotencyOwner, _ := r.Context().Value(uploadIdempotencyOwnerKey).(string)
	storedOK := false
	defer func() {
		if idempotencyKey != "" && !storedOK {
			// Pre-storage failures are retryable. The middleware still owns the
			// renewable lease while this cleanup runs; the owner predicate keeps
			// a stale worker from deleting a newer attempt.
			h.clearUploadIdempotency(idempotencyKey, orgID, idempotencyOwner)
		}
	}()

	// PRO/Enterprise: 50MB limit. Credits / free: 10MB.
	// G1-01: read the tier via the shared handler.tierKey (see
	// context.go). The pre-Sprint-29 code used a handler-local
	// `contextKey("tier")` whose type identity disagreed with the
	// `middleware.tierContextKey` used by ProGuard — every lookup
	// silently missed and even Enterprise uploads stayed capped at
	// 10 MB.
	maxBytes := int64(10 << 20)
	if tier, _ := r.Context().Value(tierKey).(string); tier == "pro" || tier == "enterprise" {
		maxBytes = 50 << 20
	}

	if !isSupportedSARIFUploadMediaType(r.Header.Get("Content-Type")) {
		uploadOutcome = "unsupported_media_type"
		h.recordScanError(orgID, "", "other", "unsupported content type")
		writeJSON(w, http.StatusUnsupportedMediaType, model.SARIFUploadResponse{
			Message: "unsupported media type",
		})
		return
	}

	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBytes))
	if err != nil {
		// Record + return. http.MaxBytesReader's "too large" error message
		// contains "http: request body too large", so we infer the kind.
		kind := "decode"
		if err.Error() == "http: request body too large" {
			kind = "payload_too_large"
		}
		uploadOutcome = kind
		h.recordScanError(orgID, "", kind, err.Error())
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "invalid request body or payload too large",
		})
		return
	}

	if err := validateJSONDepth(body, maxSARIFUploadJSONDepth); err != nil {
		uploadOutcome = "json_depth"
		h.recordScanError(orgID, "", "decode", err.Error())
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "invalid request body or payload too large",
		})
		return
	}

	var req model.SARIFUploadRequest
	if err := json.Unmarshal(body, &req); err != nil {
		uploadOutcome = "decode"
		h.recordScanError(orgID, "", "decode", err.Error())
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "invalid request body or payload too large",
		})
		return
	}

	if req.Report == nil {
		uploadOutcome = "missing_fields"
		h.recordScanError(orgID, req.Repository, "missing_fields", "report missing")
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "report field is required",
		})
		return
	}
	if req.Repository == "" {
		req.Repository = "redacted"
	}

	rawReport, err := json.Marshal(req.Report)
	if err != nil {
		uploadOutcome = "marshal_error"
		writeJSON(w, http.StatusBadRequest, model.SARIFUploadResponse{
			Message: "failed to serialize report",
		})
		return
	}

	if err := parser.ValidateReportFormat(rawReport); err != nil {
		uploadOutcome = "invalid_report_format"
		h.recordScanError(orgID, req.Repository, "parse", err.Error())
		status := http.StatusBadRequest
		if parser.IsUnrecognizedReportFormat(err) {
			status = http.StatusUnprocessableEntity
		}
		writeJSON(w, status, model.SARIFUploadResponse{
			Message: "invalid report format",
		})
		return
	}

	if orgID == "" {
		uploadOutcome = "no_org"
		writeJSON(w, http.StatusUnauthorized, model.SARIFUploadResponse{
			Message: "organization context required",
		})
		return
	}

	reportID := uuid.New().String()

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	if idempotencyKey != "" && !h.prepareUploadIdempotency(
		ctx, idempotencyKey, orgID, idempotencyOwner, reportID,
	) {
		uploadOutcome = "idempotency_error"
		writeJSON(w, http.StatusServiceUnavailable, model.SARIFUploadResponse{
			Message: "upload could not be prepared safely",
		})
		return
	}

	// Store the report, consume any supplied paid identity, and apply any
	// standalone charge in one tenant-scoped transaction. A failure cannot
	// leave a durable report without its charge or spend a credit without the
	// report.
	storeTx, err := h.scoped.Begin(ctx)
	if err == nil {
		defer storeTx.Rollback(ctx)
		_, err = storeTx.Exec(ctx,
			`INSERT INTO sarif_reports
			 (id, org_id, repository, commit_sha, branch, tool_name, raw_report, parse_state, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
			reportID, orgID, req.Repository, req.CommitSHA, req.Branch, req.ToolName, rawReport,
			model.ReportParseStateNeedsAttention, time.Now().UTC(),
		)
	}
	if err == nil && uploadReceiptID != "" {
		var tag pgconn.CommandTag
		tag, err = storeTx.Exec(ctx,
			`UPDATE upload_receipts
			 SET status = 'redeemed', redeemed_at = NOW()
			 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
			uploadReceiptID, orgID,
		)
		if err == nil && tag.RowsAffected() != 1 {
			err = errUploadIdentityConflict
		}
	}
	if err == nil && reservationID != "" {
		var tag pgconn.CommandTag
		tag, err = storeTx.Exec(ctx,
			`UPDATE scan_reservations
			 SET status = 'completed', completed_at = NOW()
			 WHERE id = $1 AND org_id = $2 AND status = 'pending'
			   AND expires_at > NOW()`,
			reservationID, orgID,
		)
		if err == nil && tag.RowsAffected() != 1 {
			err = errUploadIdentityConflict
		}
		if err == nil {
			tag, err = storeTx.Exec(ctx,
				`UPDATE licenses
				 SET credits = credits - 1,
				     reserved_credits = GREATEST(0, reserved_credits - 1)
				 WHERE org_id = $1 AND active = true AND credits >= 1`,
				orgID,
			)
			if err == nil && tag.RowsAffected() != 1 {
				err = errUploadCreditUnavailable
			}
		}
	}
	if err == nil && meterStandalone {
		var tag pgconn.CommandTag
		tag, err = storeTx.Exec(ctx,
			`UPDATE licenses
			 SET credits = credits - 1
			 WHERE org_id = $1 AND active = true
			   AND credits - reserved_credits >= 1`,
			orgID,
		)
		if err == nil && tag.RowsAffected() != 1 {
			err = errUploadCreditUnavailable
		}
		if err == nil {
			_, err = storeTx.Exec(ctx,
				`INSERT INTO scan_reservations
				 (org_id, status, completed_at)
				 VALUES ($1, 'completed', NOW())`,
				orgID,
			)
		}
	}
	if err == nil && idempotencyKey != "" {
		var tag pgconn.CommandTag
		tag, err = storeTx.Exec(ctx,
			`UPDATE sarif_upload_idempotency
			 SET state = 'stored', report_id = $4, prepared_report_id = NULL,
			     lease_expires_at = NOW() + INTERVAL '30 seconds', updated_at = NOW()
			 WHERE org_id = $1 AND idempotency_key = $2
			   AND owner_token = $3 AND state = 'processing'`,
			orgID, idempotencyKey, idempotencyOwner, reportID,
		)
		if err == nil && tag.RowsAffected() != 1 {
			err = errUploadOwnershipLost
		}
	}
	if err == nil {
		err = storeTx.Commit(ctx)
	}
	if err != nil {
		switch {
		case errors.Is(err, errUploadIdentityConflict):
			uploadOutcome = "upload_conflict"
			writeJSON(w, http.StatusConflict, map[string]string{
				"error": "upload_conflict", "message": "The upload identity could not be accepted.",
			})
			return
		case errors.Is(err, errUploadCreditUnavailable):
			uploadOutcome = "no_credits"
			writeJSON(w, http.StatusPaymentRequired, map[string]string{
				"error": "no_credits", "message": "No upload credit is available.",
			})
			return
		case errors.Is(err, errUploadOwnershipLost):
			uploadOutcome = "idempotency_error"
			writeJSON(w, http.StatusServiceUnavailable, model.SARIFUploadResponse{
				Message: "upload ownership changed; retry the same upload",
			})
			return
		}
		uploadOutcome = "storage_error"
		h.log.Error("failed to store SARIF report", "error", err, "org_id", orgID)
		h.recordScanError(orgID, req.Repository, "storage", err.Error())
		writeJSON(w, http.StatusInternalServerError, model.SARIFUploadResponse{
			Message: "failed to store report",
		})
		return
	}

	h.log.Info("SARIF report stored", "id", reportID, "org_id", orgID, "repo", req.Repository)

	// The report is durably stored — past this point the credit is earned and
	// must not be refunded (a parser failure below still returns 201 and keeps
	// the data, so refunding would be a free-scan loophole).
	storedOK = true

	// G1-17: parse SARIF in a context detached from r.Context(). The
	// global chimw.Timeout(30s) clamps any child of r.Context() to
	// 30s, so the prior `context.WithTimeout(r.Context(), 60s)` was
	// effectively a 30s budget — large Enterprise SARIF blobs
	// (100k findings) silently failed mid-parse, the report row was
	// already stored, and the credit had just been billed. Use
	// context.Background() so the parser owns its own 60s budget
	// regardless of whether the client disconnected.
	parseCtx, parseCancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer parseCancel()
	// INFRA-004: the parser writes findings/teams through the RLS-scoped pool,
	// which reads org_id from the context. parseCtx is detached from
	// r.Context() (above) so re-inject org_id, or scoped writes fail closed.
	parseCtx = context.WithValue(parseCtx, orgIDKey, orgID)

	parseResult, parseErr := h.parser.Parse(parseCtx, reportID, orgID, req.Repository, req.Branch, rawReport)
	if parseErr != nil {
		// Report row is durably stored but findings extraction failed —
		// we still respond 201 (the data is not lost), so the metric
		// outcome is `parse_error` rather than `success`.
		uploadOutcome = "parse_error"
		h.log.Error("failed to parse SARIF findings", "error", parseErr, "report_id", reportID)
		h.recordScanError(orgID, req.Repository, "parse", parseErr.Error())
		// Report is stored but findings extraction failed. Keep the customer
		// response generic: raw parser errors can contain report content or
		// provider values and belong only in the masked internal error record.
		response := model.SARIFUploadResponse{
			ID:      reportID,
			Message: "report stored but finding extraction was incomplete",
		}
		if idempotencyKey != "" && !h.completeUploadIdempotency(
			idempotencyKey, orgID, idempotencyOwner, response, http.StatusCreated,
		) {
			writeJSON(w, http.StatusServiceUnavailable, model.SARIFUploadResponse{
				ID: reportID, Message: "report stored; response reconciliation is pending",
			})
			return
		}
		writeJSON(w, http.StatusCreated, response)
		return
	}

	h.log.Info("SARIF findings extracted",
		"report_id", reportID,
		"findings", parseResult.FindingsInserted,
		"skipped_results", parseResult.SkippedResults,
		"suppressed", parseResult.Suppressed,
		"teams", parseResult.TeamsUpserted,
		"baseline_branch", parseResult.BaselineBranch,
		"baseline_source", parseResult.BaselineSource,
		"baseline_legacy_fingerprint_matches", parseResult.BaselineLegacyFingerprintMatches,
	)

	// Increment scan_count on the license. rank=72: the outer ctx was created
	// with a 10s timeout that started ticking before parser.Parse, which
	// itself can run up to 60s under its own detached parseCtx (G1-17). For
	// any non-trivial Enterprise scan the outer ctx is already expired by the
	// time we get here, silently no-op'ing this UPDATE (pg DEADLINE EXCEEDED
	// returns 0 rows affected). Detach via context.WithoutCancel so the
	// chimw.RequestID/RealIP/logger context values are still threaded — only
	// the 10s deadline is dropped — then give this one statement its own 5s
	// budget. Do NOT move parser.Parse inside the sarif_reports tx: G1-17
	// explicitly detached it to escape the global chimw.Timeout(30s) clamp.
	scanCountCtx, scanCountCancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer scanCountCancel()
	if _, err := h.db.Exec(scanCountCtx, `UPDATE licenses SET scan_count = scan_count + 1 WHERE org_id = $1 AND active = true`, orgID); err != nil {
		h.log.Error("failed to increment scan count", "error", err, "org_id", orgID)
	}

	// Per-tenant integration config — quiet by default. The founder's global
	// SLACK_WEBHOOK_URL / JIRA_* env-vars are reserved for ops alerts
	// (signups, upgrades) and are NOT used for customer scan output.
	slackCfg := GetSlackConfig(h.db, ctx, orgID, h.cr)
	jiraCfg := GetJiraConfig(h.db, ctx, orgID, h.cr)

	// rank=70: capture chi RequestID once at the call site and pass it into
	// every async goroutine so the per-tenant Jira / Slack failure logs carry
	// the same request_id as the synchronous response — without this the
	// async logs are unreachable from the inbound request and ops can't tie
	// "your scan failed silently" to the original upload.
	reqID := chimw.GetReqID(r.Context())

	// Auto-create Jira tickets for findings at-or-above the org's configured
	// minimum severity (default: critical-only). Per-tenant Jira credentials
	// must be present and the toggle on.
	if parseResult.FindingsInserted > 0 && jiraCfg.Enabled && jiraCfg.IsComplete() {
		go h.autoCreateJiraForCriticals(reqID, orgID, reportID, req.Repository, slackCfg, jiraCfg)
	}

	// Scan summary Slack alert — gated by per-tenant Slack toggle + URL.
	// Fires when at least one finding is at or above the configured minimum
	// severity (default: critical).
	if slackCfg.Enabled && slackCfg.WebhookURL != "" {
		alertable := countAtOrAbove(parseResult, slackCfg.MinSeverity)
		if alertable > 0 {
			summary := integration.ScanSummary{
				Repository:        req.Repository,
				TotalFindings:     parseResult.FindingsInserted,
				CriticalCount:     parseResult.CriticalCount,
				TotalCostUSD:      parseResult.TotalCost,
				CostWithheldCount: parseResult.CostWithheldCount,
				CostUnknownCount:  parseResult.CostUnknownCount,
				DashboardURL:      "https://metricguard.io/overview",
			}
			go func(url, rid string, s integration.ScanSummary) {
				c := integration.NewSlackClient(url)
				if err := c.SendScanSummary(s); err != nil {
					h.log.Error("per-tenant slack scan summary failed", "error", err, "org_id", orgID, "request_id", rid)
					return
				}
				// Plan 4 Phase 3 Inc 11.5 — stamp last_alert_at on
				// successful dispatch so the Settings IntegrationLastFired
				// widget reflects the most-recent real fire. Best-effort,
				// detached context.
				recordIntegrationFire(h.db, context.Background(), orgID, "slack", h.log)
			}(slackCfg.WebhookURL, reqID, summary)
		}
	}

	message := fmt.Sprintf("report stored, %d findings extracted (%d suppressed)", parseResult.FindingsInserted, parseResult.Suppressed)
	if parseResult.ParseState == model.ReportParseStateNeedsAttention {
		message = fmt.Sprintf("report stored, %d findings ready; some results need attention", parseResult.FindingsInserted)
	}
	message += baselineDisclosure(parseResult, req.Branch)
	response := model.SARIFUploadResponse{
		ID:      reportID,
		Message: message,
	}
	if idempotencyKey != "" && !h.completeUploadIdempotency(
		idempotencyKey, orgID, idempotencyOwner, response, http.StatusCreated,
	) {
		writeJSON(w, http.StatusServiceUnavailable, model.SARIFUploadResponse{
			ID: reportID, Message: "report stored; response reconciliation is pending",
		})
		return
	}
	writeJSON(w, http.StatusCreated, response)
}

// baselineDisclosure is the upload-response clause that reports how the
// baseline was chosen and matched (R7-015). It is part of the message, not a
// separate field, so an idempotent replay (which stores only the message)
// returns the same disclosure. Empty only when nothing needs saying: the
// upload branch's own, current occurrence baseline matched every keyed row.
func baselineDisclosure(r *parser.ParseResult, uploadBranch string) string {
	if r == nil {
		return ""
	}
	branch := strings.TrimSpace(uploadBranch)
	if r.BaselineSource == "" {
		if !r.BaselineMissed {
			return ""
		}
		// Baselines are never borrowed from another branch, so say which
		// branches have one: a repository baselined under e.g. master gets
		// none on feature-branch or branch-less (detached-HEAD CI) uploads.
		var where string
		switch {
		case branch == "":
			where = fmt.Sprintf("upload named no branch and default branch %q has none", r.BaselineLookupBranch)
		case branch == model.DefaultBaselineBranch:
			where = fmt.Sprintf("none for branch %q", branch)
		default:
			where = fmt.Sprintf("none for branch %q or default branch %q", branch, model.DefaultBaselineBranch)
		}
		stored := "none stored for this repository"
		if r.BaselineBranchesStoredTotal > 0 {
			quoted := make([]string, len(r.BaselineBranchesStored))
			for i, b := range r.BaselineBranchesStored {
				quoted[i] = fmt.Sprintf("%q", b)
			}
			stored = "baselines exist for " + strings.Join(quoted, ", ")
			if more := r.BaselineBranchesStoredTotal - len(r.BaselineBranchesStored); more > 0 {
				stored += fmt.Sprintf(" and %d more", more)
			}
		}
		return fmt.Sprintf("; no baseline applied: %s (%s)", where, stored)
	}
	var out string
	if r.BaselineSource == parser.BaselineSourceDefaultBranch {
		if branch == "" {
			out = fmt.Sprintf("; baseline of default branch %q applied (upload named no branch)", r.BaselineBranch)
		} else {
			out = fmt.Sprintf("; baseline of default branch %q applied (branch %q has none)", r.BaselineBranch, uploadBranch)
		}
	}
	if r.BaselineOccurrenceKeysStale {
		out += "; the baseline's occurrence keys predate its latest upload (stored by an API version without occurrence support), so it was matched by fingerprint only"
	}
	if r.BaselineLegacyFingerprintMatches > 0 {
		out += fmt.Sprintf("; %d suppressed by a legacy fingerprint-only baseline, which cannot tell sinks of one rule/metric/label apart — re-upload the baseline with occurrences", r.BaselineLegacyFingerprintMatches)
	}
	if r.BaselineRowsWithoutOccurrenceKey > 0 {
		out += fmt.Sprintf("; %d findings carry no occurrence key (partialFingerprints.primaryLocationLineHash; native JSON reports have none) and cannot match the occurrence baseline", r.BaselineRowsWithoutOccurrenceKey)
	}
	return out
}

func (h *SARIFHandler) prepareUploadIdempotency(
	ctx context.Context, key, orgID, owner, reportID string,
) bool {
	tag, err := h.db.Exec(ctx,
		`UPDATE sarif_upload_idempotency
		 SET prepared_report_id = $3, updated_at = NOW()
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $4 AND state = 'processing'`,
		orgID, key, reportID, owner,
	)
	if err != nil {
		h.log.Error("prepare upload idempotency failed", "error", err, "org_id", orgID)
		return false
	}
	return tag.RowsAffected() == 1
}

func (h *SARIFHandler) completeUploadIdempotency(
	key, orgID, owner string,
	response model.SARIFUploadResponse,
	status int,
) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	tag, err := h.db.Exec(ctx,
		`UPDATE sarif_upload_idempotency
		 SET state = 'completed', response_status = $3, response_message = $4,
		     updated_at = NOW()
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $6 AND state = 'stored' AND report_id = $5`,
		orgID, key, status, response.Message, response.ID, owner,
	)
	if err != nil {
		h.log.Error("complete upload idempotency failed", "error", err, "org_id", orgID)
		return false
	}
	return tag.RowsAffected() == 1
}

func (h *SARIFHandler) clearUploadIdempotency(key, orgID, owner string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := h.db.Exec(ctx,
		`DELETE FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $3 AND state = 'processing'`,
		orgID, key, owner,
	); err != nil {
		h.log.Error("clear upload idempotency failed", "error", err, "org_id", orgID)
	}
}

// recordScanError persists a failed upload attempt to the scan_errors table
// so the founder dashboard can surface recent breakage. All-async / fire-
// and-forget — never blocks the user response. Best-effort: a failure here
// is logged at WARN and otherwise silent.
func (h *SARIFHandler) recordScanError(orgID, repository, errorType, message string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		// G1-19: redact sensitive tokens before INSERT — the slog
		// MaskingHandler only covers values that pass through `slog`,
		// not values written straight to the DB.
		message = maskScanErrorMessage(message)
		// Cap message length to keep the table small even when the SDK
		// returns a verbose stack trace.
		if len(message) > 2000 {
			message = message[:2000] + "…"
		}
		if _, err := h.db.Exec(ctx,
			`INSERT INTO scan_errors (org_id, repository, error_type, error_message)
			 VALUES ($1, $2, $3, $4)`,
			orgID, repository, errorType, message,
		); err != nil {
			h.log.Warn("scan_errors insert failed", "error", err, "org_id", orgID)
		}
	}()
}

// completeReservation is retained for legacy reconciliation and its focused
// transaction tests. Live uploads now perform this transition inside the
// report-storage transaction above. It marks a reservation completed and
// deducts 1 credit. Returns true only when THIS call claimed the pending row
// (RowsAffected == 1) and committed the deduction; an already-completed /
// expired / cross-org / missing reservation returns false with no deduction.
//
// Gate 0 #4 (post-R923 INFRA-001): both the status transition and the deduction
// are scoped to the uploading org and gated on `status = 'pending'`, so only
// one caller can ever claim a given reservation and exactly one row for that
// org is ever touched. (CLI-supplied header reservations are claimed earlier,
// atomically, in the middleware — they never reach this path.)
func (h *SARIFHandler) completeReservation(reservationID, orgID string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("complete reservation: begin tx", "error", err, "reservation_id", reservationID)
		return false
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx,
		`UPDATE scan_reservations
		 SET status = 'completed', completed_at = NOW()
		 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
		reservationID, orgID,
	)
	if err != nil {
		h.log.Error("complete reservation: update", "error", err, "reservation_id", reservationID)
		return false
	}
	if tag.RowsAffected() == 0 {
		// Already completed / expired / not ours — do not deduct.
		return false
	}

	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET credits = credits - 1, reserved_credits = GREATEST(0, reserved_credits - 1)
		 WHERE id = (SELECT id FROM licenses
		             WHERE org_id = $1
		             AND active = true LIMIT 1)`,
		orgID,
	); err != nil {
		h.log.Error("complete reservation: deduct credit", "error", err, "reservation_id", reservationID)
		return false
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("complete reservation: commit", "error", err, "reservation_id", reservationID)
		return false
	}
	h.log.Info("credit deducted (sarif/upload)", "reservation_id", reservationID)
	return true
}

// releaseReservation is retained for legacy reconciliation and focused tests.
// Live upload validation does not create a pre-storage hold. This helper gives
// back a held credit when a legacy upload
// fails before completion (e.g. body too large, storage error). It releases the
// hold (status pending->expired, reserved_credits-1) — it never touches the
// spendable `credits` balance, because a metered reservation was never billed.
// Scoped to the org (Gate 0 #4) and a no-op when no pending reservation matches.
func (h *SARIFHandler) releaseReservation(reservationID, orgID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("release reservation: begin tx", "error", err, "reservation_id", reservationID)
		return
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx,
		`UPDATE scan_reservations
		 SET status = 'expired'
		 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
		reservationID, orgID,
	)
	if err != nil {
		h.log.Error("release reservation: update", "error", err, "reservation_id", reservationID)
		return
	}
	if tag.RowsAffected() == 0 {
		return
	}

	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET reserved_credits = GREATEST(0, reserved_credits - 1)
		 WHERE id = (SELECT id FROM licenses
		             WHERE org_id = $1
		             AND active = true LIMIT 1)`,
		orgID,
	); err != nil {
		h.log.Error("release reservation: free reserve", "error", err, "reservation_id", reservationID)
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("release reservation: commit", "error", err, "reservation_id", reservationID)
		return
	}
	h.log.Info("credit reservation released (upload failed)", "reservation_id", reservationID)
}

// refundReservation is retained for legacy reconciliation and focused tests.
// The current gate is validation-only and does not call it. It reverses an old
// gate-time deduction: credits+1 and
// marks the reservation expired. Scoped to the org and gated on the reservation
// being in the 'completed' state the gate left it in, so it runs at most once.
func (h *SARIFHandler) refundReservation(reservationID, orgID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("refund reservation: begin tx", "error", err, "reservation_id", reservationID)
		return
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx,
		`UPDATE scan_reservations
		 SET status = 'expired'
		 WHERE id = $1 AND org_id = $2 AND status = 'completed'`,
		reservationID, orgID,
	)
	if err != nil {
		h.log.Error("refund reservation: update", "error", err, "reservation_id", reservationID)
		return
	}
	if tag.RowsAffected() == 0 {
		// Not in the gate-completed state (already refunded / never billed here).
		return
	}

	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET credits = credits + 1
		 WHERE id = (SELECT id FROM licenses
		             WHERE org_id = $1
		             AND active = true LIMIT 1)`,
		orgID,
	); err != nil {
		h.log.Error("refund reservation: restore credit", "error", err, "reservation_id", reservationID)
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("refund reservation: commit", "error", err, "reservation_id", reservationID)
		return
	}
	h.log.Info("credit refunded (upload failed after gate billing)", "reservation_id", reservationID)
}

// autoCreateJiraForCriticals queries critical findings for a report and
// dispatches Jira tickets, with fingerprint-based idempotency:
//
//   - Filters findings by the org's per-tenant min_severity (default critical).
//   - Skips rows whose own jira_issue_key is already set (re-delivered webhook).
//   - For new rows, looks up any sibling finding in the same org with the same
//     fingerprint that already has a Jira key — if found, links to it instead
//     of creating a duplicate.
//   - Creates one Jira issue per unique fingerprint and writes the returned
//     issue key back to every row sharing that fingerprint.
//
// The per-finding Slack alert was removed — the scan-summary card is enough,
// and per-finding alerts were just channel spam in practice.
func (h *SARIFHandler) autoCreateJiraForCriticals(reqID, orgID, reportID, repository string, slackCfg SlackConfig, jiraCfg JiraConfig) {
	_ = slackCfg // retained for signature compat — no per-finding Slack alerts
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	severities := SeveritiesAtOrAbove(jiraCfg.MinSeverity)

	rows, err := h.db.Query(ctx,
		`SELECT id, rule_id, severity, message, file_path, fingerprint
		 FROM findings
		 WHERE report_id = $1 AND org_id = $2 AND severity = ANY($3) AND jira_issue_key = ''`,
		reportID, orgID, severities,
	)
	if err != nil {
		h.log.Error("failed to query findings for auto-jira", "error", err, "min_severity", jiraCfg.MinSeverity, "org_id", orgID, "request_id", reqID)
		return
	}

	type pending struct {
		id, ruleID, severity, message, filePath, fingerprint string
	}
	var batch []pending
	for rows.Next() {
		var p pending
		if err := rows.Scan(&p.id, &p.ruleID, &p.severity, &p.message, &p.filePath, &p.fingerprint); err != nil {
			continue
		}
		batch = append(batch, p)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("rows iteration error in autoCreateJiraForCriticals", "error", err, "org_id", orgID, "request_id", reqID)
	}
	rows.Close()

	// Construct per-tenant Jira client once for the whole batch.
	var jiraC *integration.JiraClient
	if jiraCfg.Enabled && jiraCfg.IsComplete() {
		jiraC = integration.NewJiraClient(jiraCfg.BaseURL, jiraCfg.Email, jiraCfg.APIToken, jiraCfg.ProjectKey)
	}

	// Cache fingerprint → Jira issue key resolution within this run, so two
	// findings with the same fingerprint in the same scan only spawn one
	// Jira call.
	resolved := map[string]string{}

	if jiraC == nil {
		return // nothing to do — Slack scan-summary already fired in the caller
	}

	for _, p := range batch {
		finding := integration.CriticalFinding{
			RuleID: p.ruleID, Severity: p.severity,
			Repository: repository, FilePath: p.filePath, Message: p.message,
		}

		key, ok := resolved[p.fingerprint]
		if !ok && p.fingerprint != "" {
			// Look for an existing Jira ticket for this fingerprint anywhere
			// in this org.
			if err := h.db.QueryRow(ctx,
				`SELECT jira_issue_key FROM findings
				 WHERE org_id = $1 AND fingerprint = $2 AND jira_issue_key != ''
				 LIMIT 1`,
				orgID, p.fingerprint,
			).Scan(&key); err != nil {
				key = "" // none found
			}
		}

		if key == "" {
			// First sighting of this fingerprint — create the issue.
			created, cerr := jiraC.CreateIssue(finding)
			if cerr != nil {
				h.log.Error("auto-jira: create failed", "error", cerr, "fingerprint", p.fingerprint, "org_id", orgID, "request_id", reqID)
				continue
			}
			key = created
			// Plan 4 Phase 3 Inc 11.5 — stamp last_alert_at on the first
			// successful Jira fire in this batch so the Settings
			// IntegrationLastFired widget reflects the most-recent real
			// fire. Best-effort, detached context. Only fires when a NEW
			// issue is created (not when an existing fingerprint is
			// re-linked), to keep the heartbeat aligned with actual
			// outbound network calls.
			recordIntegrationFire(h.db, context.Background(), orgID, "jira", h.log)
		}

		if key != "" {
			resolved[p.fingerprint] = key
			if _, err := h.db.Exec(ctx,
				`UPDATE findings SET jira_issue_key = $1
				 WHERE org_id = $2 AND fingerprint = $3 AND jira_issue_key = ''`,
				key, orgID, p.fingerprint,
			); err != nil {
				h.log.Error("auto-jira: persist issue key", "error", err, "key", key, "org_id", orgID, "request_id", reqID)
			}
		}
	}
}
