package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/metricguard/api/internal/model"
)

func TestFindingSummaryCostWithheldUnknownIsExplicit(t *testing.T) {
	body, err := json.Marshal(model.FindingSummary{})
	if err != nil {
		t.Fatal(err)
	}

	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	value, present := got["cost_withheld"]
	if !present {
		t.Fatalf("cost_withheld must be explicit for historical rows: %s", body)
	}
	if value != nil {
		t.Fatalf("historical unknown cost_withheld must remain null, got %v: %s", value, body)
	}
}

// TestFindingsCostWithheldLegacyUploadReadCompatibility posts the producer
// contract used before cost_withheld existed as a payload field, then reads
// the inserted findings through both customer endpoints. The numeric value
// remains additive/backward-compatible; cost_withheld disambiguates null,
// a genuine zero, and an older producer that omitted economic_impact.
//
// This is DB-gated because only a real parser INSERT plus the real SELECT/Scan
// paths catch pgx's variadic column-alignment and SQL-nullability failures.
func TestFindingsCostWithheldLegacyUploadReadCompatibility(t *testing.T) {
	pool := b1TestPool(t)
	defer pool.Close()

	ctx := context.Background()
	org := "org_costread_" + uuid.NewString()[:8]
	if _, err := pool.Exec(ctx, `INSERT INTO orgs (org_id) VALUES ($1)`, org); err != nil {
		t.Fatalf("seed org: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM orgs WHERE org_id = $1`, org)
	})
	// Registered after the org cleanup so LIFO cleanup removes child report /
	// finding rows before deleting the parent org.
	clearSarifReports(t, pool, org)

	// Legacy producer shape: no cost_withheld key exists anywhere in the
	// payload. The parser derives it from estimated_monthly_cost being null,
	// numeric zero, or absent with the entire economic_impact block.
	report := map[string]any{
		"engine_name":    "MetricGuard",
		"engine_version": "1.9.1-legacy",
		"findings": []any{
			map[string]any{
				"rule_id": "MG-LEGACY-NO-IMPACT", "severity": "high",
				"message":   "legacy producer omitted economic impact",
				"file_path": "legacy/no_impact.go", "line_number": 10,
			},
			map[string]any{
				"rule_id": "MG-WITHHELD-COST", "severity": "high",
				"message":   "producer deliberately withheld cost",
				"file_path": "legacy/withheld.go", "line_number": 20,
				"economic_impact": map[string]any{
					"estimated_monthly_cost": nil,
					"metric_cardinality":     5000,
				},
			},
			map[string]any{
				"rule_id": "MG-REAL-ZERO-COST", "severity": "high",
				"message":   "producer explicitly priced the finding at zero",
				"file_path": "legacy/zero.go", "line_number": 30,
				"economic_impact": map[string]any{
					"estimated_monthly_cost": 0.0,
					// Match the withheld fixture's other economic fields so the
					// new boolean is the only distinction between their cost states.
					"metric_cardinality": 5000,
				},
			},
		},
	}

	upload := newUploadHandler(t, pool)
	uploadRec := doUpload(
		upload,
		uploadCtx(org, "", false, "enterprise"),
		uploadRequestBody(t, "acme/costread", report, 0),
	)
	if uploadRec.Code != http.StatusCreated {
		t.Fatalf("legacy upload: want 201, got %d body=%s", uploadRec.Code, uploadRec.Body.String())
	}

	findings := NewFindingsHandler(pool, quietLogger(), nil)
	listReq := httptest.NewRequest(http.MethodGet, "/api/v1/findings?limit=10", nil)
	listReq = listReq.WithContext(context.WithValue(listReq.Context(), orgIDKey, org))
	listRec := httptest.NewRecorder()
	findings.List(listRec, listReq)
	if listRec.Code != http.StatusOK {
		t.Fatalf("List: want 200, got %d body=%s", listRec.Code, listRec.Body.String())
	}

	var listBody struct {
		Findings []map[string]any `json:"findings"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listBody); err != nil {
		t.Fatalf("decode List: %v body=%s", err, listRec.Body.String())
	}
	if len(listBody.Findings) != 3 {
		t.Fatalf("List: want 3 findings, got %d body=%s", len(listBody.Findings), listRec.Body.String())
	}
	t.Logf("List after: %s", listRec.Body.String())

	byRule := make(map[string]map[string]any, len(listBody.Findings))
	for _, finding := range listBody.Findings {
		byRule[finding["rule_id"].(string)] = finding
	}
	want := map[string]bool{
		"MG-WITHHELD-COST":  true,
		"MG-REAL-ZERO-COST": false,
	}
	for ruleID, wantWithheld := range want {
		row, ok := byRule[ruleID]
		if !ok {
			t.Fatalf("List missing %s: %s", ruleID, listRec.Body.String())
		}
		gotWithheld, present := row["cost_withheld"]
		if !present || gotWithheld != wantWithheld {
			t.Fatalf("List %s cost_withheld: got %v present=%v want %v",
				ruleID, gotWithheld, present, wantWithheld)
		}
		if row["estimated_monthly_cost"] != float64(0) {
			t.Fatalf("List %s numeric compatibility changed: got %v want 0",
				ruleID, row["estimated_monthly_cost"])
		}

		detail := getFindingDetailForCostReadTest(t, findings, org, row["id"].(string))
		gotWithheld, present = detail["cost_withheld"]
		if !present || gotWithheld != wantWithheld {
			t.Fatalf("GetByID %s cost_withheld: got %v present=%v want %v",
				ruleID, gotWithheld, present, wantWithheld)
		}
		if detail["estimated_monthly_cost"] != float64(0) {
			t.Fatalf("GetByID %s numeric compatibility changed: got %v want 0",
				ruleID, detail["estimated_monthly_cost"])
		}
	}
	legacyRow := byRule["MG-LEGACY-NO-IMPACT"]
	if value, present := legacyRow["cost_withheld"]; !present || value != nil {
		t.Fatalf("List legacy omitted economic impact: got %v present=%v want explicit null",
			value, present)
	}
	legacyDetail := getFindingDetailForCostReadTest(
		t, findings, org, legacyRow["id"].(string),
	)
	if value, present := legacyDetail["cost_withheld"]; !present || value != nil {
		t.Fatalf("GetByID legacy omitted economic impact: got %v present=%v want explicit null",
			value, present)
	}

	// Re-run both endpoints after an explicit SQL rewrite to pin pre-migration
	// stored NULL as well as the parser-produced legacy NULL above.
	legacyID := byRule["MG-LEGACY-NO-IMPACT"]["id"].(string)
	if _, err := pool.Exec(ctx,
		`UPDATE findings SET cost_withheld = NULL WHERE id = $1`, legacyID,
	); err != nil {
		t.Fatalf("recreate historical cost_withheld NULL: %v", err)
	}
	historicalListReq := httptest.NewRequest(
		http.MethodGet, "/api/v1/findings?limit=1&finding_ids="+legacyID, nil,
	)
	historicalListReq = historicalListReq.WithContext(
		context.WithValue(historicalListReq.Context(), orgIDKey, org),
	)
	historicalListRec := httptest.NewRecorder()
	findings.List(historicalListRec, historicalListReq)
	if historicalListRec.Code != http.StatusOK {
		t.Fatalf("historical List: want 200, got %d body=%s",
			historicalListRec.Code, historicalListRec.Body.String())
	}
	var historicalList struct {
		Findings []map[string]any `json:"findings"`
	}
	if err := json.Unmarshal(historicalListRec.Body.Bytes(), &historicalList); err != nil {
		t.Fatalf("decode historical List: %v body=%s", err, historicalListRec.Body.String())
	}
	if len(historicalList.Findings) != 1 || historicalList.Findings[0]["cost_withheld"] != nil {
		t.Fatalf("historical List must expose cost_withheld:null: %s", historicalListRec.Body.String())
	}
	historicalDetail := getFindingDetailForCostReadTest(t, findings, org, legacyID)
	if value, present := historicalDetail["cost_withheld"]; !present || value != nil {
		t.Fatalf("historical GetByID cost_withheld: got %v present=%v want explicit null",
			value, present)
	}
}

func getFindingDetailForCostReadTest(
	t *testing.T, h *FindingsHandler, orgID, findingID string,
) map[string]any {
	t.Helper()
	routeCtx := chi.NewRouteContext()
	routeCtx.URLParams.Add("id", findingID)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/findings/"+findingID, nil)
	req = req.WithContext(context.WithValue(
		context.WithValue(req.Context(), chi.RouteCtxKey, routeCtx), orgIDKey, orgID,
	))
	rec := httptest.NewRecorder()
	h.GetByID(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GetByID: want 200, got %d body=%s", rec.Code, rec.Body.String())
	}

	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode GetByID: %v body=%s", err, rec.Body.String())
	}
	t.Logf("GetByID after: %s", rec.Body.String())
	return body
}
