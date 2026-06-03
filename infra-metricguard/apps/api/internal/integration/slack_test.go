package integration

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// Audit batch rank=51 (R934-followup infra-metricguard audit, MEDIUM).
// Unit tests for SlackClient.SendCardinalityAlert + SendScanSummary via
// httptest. Cover webhook URL hit count, blocks[] payload shape, and
// non-200 → error.

func TestSlack_SendCardinalityAlert_PayloadShapeAndHit(t *testing.T) {
	var hits int32
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	c := NewSlackClient(srv.URL)
	if err := c.SendCardinalityAlert(sampleFinding()); err != nil {
		t.Fatalf("SendCardinalityAlert: %v", err)
	}
	if got := atomic.LoadInt32(&hits); got != 1 {
		t.Fatalf("webhook hit %d times, want 1", got)
	}
	blocks, _ := body["blocks"].([]any)
	if len(blocks) == 0 {
		t.Fatalf("payload must have blocks[]: %v", body)
	}
	first, _ := blocks[0].(map[string]any)
	if first["type"] != "header" {
		t.Errorf("first block type = %v, want header", first["type"])
	}
}

func TestSlack_SendScanSummary_PayloadShapeAndHit(t *testing.T) {
	var hits int32
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &body)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	c := NewSlackClient(srv.URL)
	if err := c.SendScanSummary(ScanSummary{
		Repository: "metricguard/widgets", TotalFindings: 12, CriticalCount: 3,
		TotalCostUSD: 250.75, DashboardURL: "https://dashboard.metricguard.io/overview",
	}); err != nil {
		t.Fatalf("SendScanSummary: %v", err)
	}
	if got := atomic.LoadInt32(&hits); got != 1 {
		t.Fatalf("webhook hit %d times, want 1", got)
	}
	blocks, _ := body["blocks"].([]any)
	if len(blocks) == 0 {
		t.Fatalf("payload must have blocks[]: %v", body)
	}
}

func TestSlack_Non200_ReturnsError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "rate limited", http.StatusTooManyRequests)
	}))
	defer srv.Close()

	c := NewSlackClient(srv.URL)
	if err := c.SendCardinalityAlert(sampleFinding()); err == nil {
		t.Fatalf("expected error on 429, got nil")
	}
}

func TestSlack_Enabled_HonoursEmptyURL(t *testing.T) {
	if (&SlackClient{webhookURL: ""}).Enabled() {
		t.Error("Enabled() should be false on empty URL")
	}
	if !(&SlackClient{webhookURL: "https://hook.example.com/x"}).Enabled() {
		t.Error("Enabled() should be true on non-empty URL")
	}
}
