export const dynamic = "force-dynamic";

import { FindingsTable, type FindingRow } from "@/components/dashboard/findings-table";

const findings: FindingRow[] = [
  { id: "f-001", rule: "unused-metric-export", severity: "High", repo: "billing-service", file: "src/metrics.go:42", status: "Open", cost: 340, confidence: 0.91 },
  { id: "f-002", rule: "unsampled-trace-span", severity: "Medium", repo: "api-gateway", file: "handlers/auth.py:118", status: "Open", cost: 180, confidence: 0.78 },
  { id: "f-003", rule: "high-cardinality-metric", severity: "Critical", repo: "billing-service", file: "internal/metrics/prometheus.go:42", status: "Open", cost: 1420, confidence: 0.94 },
  { id: "f-004", rule: "unindexed-log-field", severity: "Low", repo: "frontend-bff", file: "src/logger.ts:23", status: "Resolved", cost: 45, confidence: 0.86 },
  { id: "f-005", rule: "missing-metric-label", severity: "Medium", repo: "payment-service", file: "internal/prom.go:56", status: "Open", cost: 220, confidence: 0.82 },
  { id: "f-006", rule: "high-cardinality-metric", severity: "High", repo: "user-service", file: "metrics/custom.go:31", status: "Open", cost: 720, confidence: 0.88 },
  { id: "f-007", rule: "duplicate-dashboard-panel", severity: "Low", repo: "infra-grafana", file: "dashboards/api.json:142", status: "Resolved", cost: 30, confidence: 0.95 },
  { id: "f-008", rule: "unbounded-trace-attribute", severity: "Critical", repo: "order-service", file: "tracing/span.go:95", status: "Open", cost: 980, confidence: 0.92 },
  { id: "f-009", rule: "oversized-log-payload", severity: "High", repo: "data-pipeline", file: "ingest/transform.go:87", status: "Open", cost: 560, confidence: 0.89 },
  { id: "f-010", rule: "missing-metric-label", severity: "Medium", repo: "order-service", file: "internal/metrics.go:14", status: "Open", cost: 190, confidence: 0.76 },
  { id: "f-011", rule: "high-cardinality-metric", severity: "Critical", repo: "data-pipeline", file: "metrics/custom.go:67", status: "Open", cost: 1100, confidence: 0.96 },
  { id: "f-012", rule: "stale-metric-series", severity: "Low", repo: "api-gateway", file: "metrics/http.go:33", status: "Resolved", cost: 85, confidence: 0.91 },
];

export default function FindingsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Findings</h1>
        <p className="text-sm text-muted-foreground">
          SARIF findings enriched with v3 engine confidence and FinOps impact scores.
        </p>
      </div>

      <FindingsTable data={findings} />
    </div>
  );
}
