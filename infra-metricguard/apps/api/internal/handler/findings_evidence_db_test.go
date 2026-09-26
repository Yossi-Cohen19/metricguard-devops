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

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/parser"
)

// D2 end-to-end: a SARIF upload carrying canonical severity, an explicit final
// classification, run/engine provenance, and Sprint-12 evidence fields must
// round-trip through the Go parser INSERT (migration 022 columns) and back out
// via the findings detail API. This is also the runtime guard for the INSERT
// placeholder alignment and the GetByID SELECT/Scan alignment — a miscount
// there is invisible to the Go compiler (pgx args are variadic).
//
// Requires MG_TEST_DB_DSN pointed at a migrated database (incl. migration 022).
func TestFindingsEvidenceRoundTrip(t *testing.T) {
	dsn := os.Getenv("MG_TEST_DB_DSN")
	if dsn == "" {
		t.Skip("MG_TEST_DB_DSN not set — skipping evidence round-trip DB test")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Skipf("connect: %v", err)
	}
	defer pool.Close()

	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	org := "org_evidence_" + uuid.NewString()[:8]
	reportID := uuid.NewString()

	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1) ON CONFLICT DO NOTHING`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO sarif_reports (id, org_id, repository, raw_report) VALUES ($1,$2,$3,'{}'::jsonb)`,
		reportID, org, "acme/widgets",
	); err != nil {
		t.Fatalf("seed sarif_report: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM sarif_reports WHERE id=$1`, reportID)
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id=$1`, org)
	})

	// SARIF with: level=error but metricguard.severity=high (D2.2), explicit
	// final classification=true_danger + status=open (D2.3), Sprint-12 evidence
	// (D2.4), and run-level engine provenance (D2.5).
	sarif := `{
	  "runs": [{
	    "tool": {"driver": {"name": "MetricGuard", "version": "9.9.9"}},
	    "properties": {"metricguard": {"engine_commit": "cafe123", "engine_version": "9.9.9"}},
	    "results": [{
	      "ruleId": "MG-GO-SSA-PARAM",
	      "level": "error",
	      "message": {"text": "dynamic label user_id"},
	      "locations": [{"physicalLocation": {"artifactLocation": {"uri": "svc/h.go"}, "region": {"startLine": 12, "snippet": {"text": "histogram.WithLabelValues(userID).Observe(1)"}}}}],
	      "properties": {"metricguard": {
	        "severity": "high",
	        "classification": "true_danger",
	        "status": "open",
	        "is_suppressed": false,
	        "fingerprint": "fp-evidence-1",
	        "ssa_sink": "prometheus.NewHistogram",
	        "matched_gate": "ssa_validated_guard",
	        "api_hint": "highCardinalityKeyValue",
	        "cardinality_class": "unbounded",
	        "engine_confidence": "HIGH",
	        "taint_path": ["handler", "buildLabels", "obs.Record"],
	        "evidence": {"ssa": {"sink": "prometheus.NewHistogram"}}
	      }}
	    }]
	  }]
	}`

	p := parser.NewSARIFParser(pool, quiet)
	res, err := p.Parse(ctx, reportID, org, "acme/widgets", "", []byte(sarif))
	if err != nil {
		t.Fatalf("parse/insert failed (INSERT alignment?): %v", err)
	}
	if res.FindingsInserted != 1 {
		t.Fatalf("expected 1 finding inserted, got %d", res.FindingsInserted)
	}

	// Find the finding id, then exercise the real GetByID handler (validates the
	// SELECT/Scan column alignment for the new columns).
	var findingID string
	if err := pool.QueryRow(ctx,
		`SELECT id FROM findings WHERE report_id=$1 LIMIT 1`, reportID,
	).Scan(&findingID); err != nil {
		t.Fatalf("locate finding: %v", err)
	}

	h := NewFindingsHandler(pool, quiet, nil)
	rctx := chi.NewRouteContext()
	rctx.URLParams.Add("id", findingID)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/"+findingID, nil)
	req = req.WithContext(context.WithValue(
		context.WithValue(req.Context(), chi.RouteCtxKey, rctx),
		orgIDKey, org,
	))
	rec := httptest.NewRecorder()
	h.GetByID(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GetByID status %d (SELECT alignment?): %s", rec.Code, rec.Body.String())
	}

	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode detail: %v", err)
	}

	// D2.2: canonical severity beat the SARIF-level collapse (error→critical).
	if got["severity"] != "high" {
		t.Errorf("severity: want high (from metricguard.severity), got %v", got["severity"])
	}
	// D2.3: actionable true_danger persisted open, not suppressed.
	if got["status"] != "open" {
		t.Errorf("status: want open, got %v", got["status"])
	}
	if got["classification"] != "true_danger" {
		t.Errorf("classification: want true_danger, got %v", got["classification"])
	}
	if got["start_line"] != float64(12) {
		t.Errorf("start_line: want 12, got %v", got["start_line"])
	}
	if got["code_snippet"] != "histogram.WithLabelValues(userID).Observe(1)" {
		t.Errorf("code_snippet not persisted: %v", got["code_snippet"])
	}
	// D2.4: Sprint-12 evidence survived.
	if got["ssa_sink"] != "prometheus.NewHistogram" {
		t.Errorf("ssa_sink not persisted: %v", got["ssa_sink"])
	}
	if got["matched_gate"] != "ssa_validated_guard" {
		t.Errorf("matched_gate not persisted: %v", got["matched_gate"])
	}
	if got["cardinality_class"] != "unbounded" {
		t.Errorf("cardinality_class not persisted: %v", got["cardinality_class"])
	}
	if _, ok := got["taint_path"]; !ok {
		t.Errorf("taint_path missing from detail response")
	}
	if _, ok := got["evidence"]; !ok {
		t.Errorf("evidence missing from detail response")
	}
	// D2.5: run-level provenance fell back onto the finding.
	if got["engine_commit"] != "cafe123" {
		t.Errorf("engine_commit not persisted: %v", got["engine_commit"])
	}
}
