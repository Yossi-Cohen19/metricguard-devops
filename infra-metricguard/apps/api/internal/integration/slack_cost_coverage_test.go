package integration

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// CostImpactText is the fail-closed rendering shared by the Slack summary
// and the Jira scan-summary message: bare "$X/mo" ONLY at full coverage,
// explicit partial disclosure otherwise, and never "$0.00" when no finding
// stated a cost.
func TestScanSummaryCostImpactText(t *testing.T) {
	cases := []struct {
		name string
		s    ScanSummary
		want string
	}{
		{
			name: "complete coverage renders bare total",
			s:    ScanSummary{TotalFindings: 12, TotalCostUSD: 250.75},
			want: "$250.75/mo",
		},
		{
			name: "withheld rows disclose partiality",
			s:    ScanSummary{TotalFindings: 12, TotalCostUSD: 250.75, CostWithheldCount: 3},
			want: "$250.75/mo (partial — 3 of 12 findings without stated cost)",
		},
		{
			name: "unknown rows count toward partiality too",
			s:    ScanSummary{TotalFindings: 12, TotalCostUSD: 250.75, CostWithheldCount: 2, CostUnknownCount: 1},
			want: "$250.75/mo (partial — 3 of 12 findings without stated cost)",
		},
		{
			name: "zero stated costs never renders a dollar figure",
			s:    ScanSummary{TotalFindings: 5, TotalCostUSD: 0, CostWithheldCount: 4, CostUnknownCount: 1},
			want: "unavailable (no stated cost on 5 findings)",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := tc.s.CostImpactText(); got != tc.want {
				t.Fatalf("CostImpactText() = %q, want %q", got, tc.want)
			}
		})
	}
}

// The partial disclosure must actually reach the Slack webhook payload —
// pin the wire bytes, not just the helper.
func TestSlackScanSummaryPayloadDisclosesPartialCost(t *testing.T) {
	var raw []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	c := NewSlackClient(srv.URL)
	err := c.SendScanSummary(ScanSummary{
		Repository: "metricguard/widgets", TotalFindings: 12, CriticalCount: 3,
		TotalCostUSD: 250.75, CostWithheldCount: 3,
		DashboardURL: "https://metricguard.io/overview",
	})
	if err != nil {
		t.Fatalf("SendScanSummary: %v", err)
	}
	if !json.Valid(raw) {
		t.Fatalf("payload is not valid JSON: %s", raw)
	}
	body := string(raw)
	if !strings.Contains(body, "partial — 3 of 12 findings without stated cost") {
		t.Fatalf("payload must disclose partial cost coverage, got: %s", body)
	}
	if strings.Contains(body, `$250.75/mo\"`) && !strings.Contains(body, "partial") {
		t.Fatalf("bare total without disclosure: %s", body)
	}
}
