package handler

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// Item 3 / INFRA-004: the SARIF tenant-write path (sarif_reports + findings) now
// runs on the RLS-scoped pool. This proves the database itself denies
// cross-tenant reads AND writes on that path, end-to-end through OrgScopedDB.
//
// Requires MG_TEST_DB_DSN (master/BYPASSRLS, to seed) and MG_TEST_DB_APP_DSN
// (the non-BYPASSRLS metricguard_app DSN) with migration pending/020d applied.
func TestRLS_SARIFReportsAndFindings(t *testing.T) {
	masterDSN := os.Getenv("MG_TEST_DB_DSN")
	appDSN := os.Getenv("MG_TEST_DB_APP_DSN")
	if masterDSN == "" || appDSN == "" {
		t.Skip("MG_TEST_DB_DSN / MG_TEST_DB_APP_DSN not set — skipping SARIF RLS DB test")
	}
	ctx := context.Background()

	master, err := pgxpool.New(ctx, masterDSN)
	if err != nil {
		t.Skipf("master pool: %v", err)
	}
	defer master.Close()
	app, err := pgxpool.New(ctx, appDSN)
	if err != nil {
		t.Skipf("app pool: %v", err)
	}
	defer app.Close()

	const orgA, orgB = "org_sarifA", "org_sarifB"
	cleanup := func() {
		_, _ = master.Exec(ctx, `DELETE FROM findings WHERE org_id IN ($1,$2)`, orgA, orgB)
		_, _ = master.Exec(ctx, `DELETE FROM sarif_reports WHERE org_id IN ($1,$2)`, orgA, orgB)
		_, _ = master.Exec(ctx, `DELETE FROM orgs WHERE org_id IN ($1,$2)`, orgA, orgB)
	}
	cleanup()
	for _, org := range []string{orgA, orgB} {
		_, _ = master.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org)
	}
	reportID := uuid.New().String()
	t.Cleanup(cleanup)

	scoped := &OrgScopedDB{app: app}
	ctxA := context.WithValue(ctx, orgIDKey, orgA)
	ctxB := context.WithValue(ctx, orgIDKey, orgB)

	// org A writes its own report + finding through the scoped pool — allowed.
	if _, err := scoped.Exec(ctxA,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, orgA, "repoA",
	); err != nil {
		t.Fatalf("org A insert sarif_reports (scoped): %v", err)
	}
	if _, err := scoped.Exec(ctxA,
		`INSERT INTO findings (report_id, org_id, rule_id, severity, repository) VALUES ($1,$2,$3,$4,$5)`,
		reportID, orgA, "MG-PY-001", "high", "repoA",
	); err != nil {
		t.Fatalf("org A insert findings (scoped): %v", err)
	}

	// org A reads them back.
	var n int
	if err := scoped.QueryRow(ctxA, `SELECT count(*) FROM sarif_reports WHERE id=$1`, reportID).Scan(&n); err != nil || n != 1 {
		t.Fatalf("org A sees own report: count=%d err=%v (want 1)", n, err)
	}
	if err := scoped.QueryRow(ctxA, `SELECT count(*) FROM findings WHERE report_id=$1`, reportID).Scan(&n); err != nil || n != 1 {
		t.Fatalf("org A sees own findings: count=%d err=%v (want 1)", n, err)
	}

	// org B cannot read org A's report/findings.
	if err := scoped.QueryRow(ctxB, `SELECT count(*) FROM sarif_reports WHERE id=$1`, reportID).Scan(&n); err != nil || n != 0 {
		t.Fatalf("RLS read leak: org B sees %d of org A's reports (want 0), err=%v", n, err)
	}
	if err := scoped.QueryRow(ctxB, `SELECT count(*) FROM findings WHERE report_id=$1`, reportID).Scan(&n); err != nil || n != 0 {
		t.Fatalf("RLS read leak: org B sees %d of org A's findings (want 0), err=%v", n, err)
	}

	// org B cannot UPDATE org A's report.
	tag, err := scoped.Exec(ctxB, `UPDATE sarif_reports SET repository='hacked' WHERE id=$1`, reportID)
	if err != nil {
		t.Fatalf("org B scoped update: %v", err)
	}
	if tag.RowsAffected() != 0 {
		t.Fatalf("RLS write leak: org B updated %d of org A's reports", tag.RowsAffected())
	}

	// org B cannot smuggle a finding into org A by spoofing org_id (WITH CHECK).
	if _, err := scoped.Exec(ctxB,
		`INSERT INTO findings (report_id, org_id, rule_id, severity, repository) VALUES ($1,$2,$3,$4,$5)`,
		reportID, orgA, "MG-PY-002", "high", "repoA",
	); err == nil {
		t.Fatal("RLS WITH CHECK leak: org B inserted a finding tagged org A")
	}

	h := NewFindingsHandler(scoped, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
	request := func(org string) model.RecentReportsResponse {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/recent-reports", nil)
		req = req.WithContext(context.WithValue(req.Context(), orgIDKey, org))
		rec := httptest.NewRecorder()
		h.RecentReports(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("recent reports for %s: status=%d body=%s", org, rec.Code, rec.Body.String())
		}
		var response model.RecentReportsResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
			t.Fatalf("decode recent reports for %s: %v", org, err)
		}
		return response
	}
	if reports := request(orgA).Reports; len(reports) != 1 || reports[0].ID != reportID {
		t.Fatalf("org A recent reports = %+v, want own report", reports)
	}
	if reports := request(orgB).Reports; len(reports) != 0 {
		t.Fatalf("RLS recent-report leak: org B saw %+v", reports)
	}
}
