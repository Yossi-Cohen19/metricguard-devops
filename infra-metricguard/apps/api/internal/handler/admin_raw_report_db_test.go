package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/go-chi/chi/v5"
)

type rawReportCaptureHandler struct {
	mu      sync.Mutex
	records []slog.Record
}

func (c *rawReportCaptureHandler) Enabled(_ context.Context, _ slog.Level) bool { return true }
func (c *rawReportCaptureHandler) Handle(_ context.Context, r slog.Record) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.records = append(c.records, r.Clone())
	return nil
}
func (c *rawReportCaptureHandler) WithAttrs(_ []slog.Attr) slog.Handler { return c }
func (c *rawReportCaptureHandler) WithGroup(_ string) slog.Handler      { return c }

func (c *rawReportCaptureHandler) findMessage(needle string) (slog.Record, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, r := range c.records {
		if strings.Contains(r.Message, needle) {
			return r, true
		}
	}
	return slog.Record{}, false
}

func rawReportDBRouter(h *AdminHandler) *chi.Mux {
	r := chi.NewRouter()
	r.Get("/api/v1/admin/reports/{report_id}/raw", h.RawReport)
	return r
}

func TestAdminRawReport_DBJSONBSizeAndFetch(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()

	ctx := context.Background()
	var dataType string
	if err := pool.QueryRow(ctx, `
		SELECT data_type
		FROM information_schema.columns
		WHERE table_schema = 'public'
		  AND table_name = 'sarif_reports'
		  AND column_name = 'raw_report'
	`).Scan(&dataType); err != nil {
		t.Fatalf("read sarif_reports.raw_report type: %v", err)
	}
	if dataType != "jsonb" {
		t.Fatalf("test DB schema drift: sarif_reports.raw_report type = %q, want jsonb", dataType)
	}

	const orgID = "org_raw_report_jsonb_test"
	const reportID = "11111111-2222-3333-4444-555555555555"
	const repo = "acme/widgets"
	const rawReport = `{"version":"2.1.0","runs":[]}`

	_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1 OR org_id = $2`, reportID, orgID)
	_, _ = pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, orgID)
	t.Cleanup(func() {
		// P6-SEC-014 (D-18): RawReport now also writes an admin_audit_log
		// row per access, so this fixture has to clean one up.
		_, _ = pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE org_id = $1`, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id = $1 OR org_id = $2`, reportID, orgID)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, orgID)
	})

	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report)
		 VALUES ($1, $2, $3, $4::jsonb)`,
		reportID, orgID, repo, rawReport,
	); err != nil {
		t.Fatalf("seed sarif report: %v", err)
	}
	var expectedRawLen int64
	if err := pool.QueryRow(ctx,
		`SELECT pg_column_size(raw_report) FROM sarif_reports WHERE id = $1`,
		reportID,
	).Scan(&expectedRawLen); err != nil {
		t.Fatalf("read raw report storage size: %v", err)
	}

	cap := &rawReportCaptureHandler{}
	h := NewAdminHandler(pool, slog.New(cap))
	router := rawReportDBRouter(h)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/reports/"+reportID+"/raw", nil)
	req.Header.Set("X-Admin-User-ID", "user_founder_test")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("raw report status = %d, want 200; body=%s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("Content-Type = %q, want application/json", ct)
	}
	if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, "acme_widgets-"+reportID[:8]+".sarif.json") {
		t.Fatalf("Content-Disposition = %q, want sanitized repository and report id", cd)
	}

	var body struct {
		Version string `json:"version"`
		Runs    []any  `json:"runs"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("raw report body is not JSON: %v\n%s", err, rec.Body.String())
	}
	if body.Version != "2.1.0" || body.Runs == nil {
		t.Fatalf("raw report body mismatch: %+v", body)
	}

	recLog, ok := cap.findMessage("admin: raw SARIF access")
	if !ok {
		t.Fatal("expected raw report access audit log line")
	}
	logged := map[string]any{}
	recLog.Attrs(func(a slog.Attr) bool {
		logged[a.Key] = a.Value.Any()
		return true
	})
	if logged["org_id"] != orgID || logged["repository"] != repo || logged["report_id"] != reportID {
		t.Fatalf("audit log attrs mismatch: %+v", logged)
	}
	loggedBytes, ok := logged["bytes"].(int64)
	if !ok {
		t.Fatalf("audit log bytes attr missing or wrong type: %+v", logged)
	}
	if loggedBytes != expectedRawLen {
		t.Fatalf("audit log bytes = %d, want pg_column_size(raw_report) %d", loggedBytes, expectedRawLen)
	}
}
