export const dynamic = "force-dynamic";

import { Info } from "lucide-react";
import { safeAuth } from "@/lib/auth-helper";
import { fetchFindingsList, type FindingSummary } from "@/lib/api";
import { EnhancedFindingsTable } from "@/components/dashboard/enhanced-findings-table";

const DEMO_FINDINGS: FindingSummary[] = [
  { id: "f-001", rule_id: "MG-GO-001", severity: "critical", message: "Prometheus metric uses unbounded label 'user_id'", repository: "billing-service", file_path: "internal/metrics/prometheus.go", confidence: 0.94, estimated_monthly_cost: 1420, status: "open", owner: "@platform-team", fingerprint: "abc123de", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-27T10:00:00Z" },
  { id: "f-002", rule_id: "MG-GO-003", severity: "critical", message: "OpenTelemetry span attribute 'db.statement' contains raw SQL", repository: "data-pipeline", file_path: "internal/db/tracing.go", confidence: 0.89, estimated_monthly_cost: 890, status: "open", owner: "@data-eng", fingerprint: "def456gh", category: "UNBOUNDED_TAG", created_at: "2026-03-27T09:30:00Z" },
  { id: "f-003", rule_id: "MG-GO-002", severity: "high", message: "Metric registered but never observed", repository: "billing-service", file_path: "internal/metrics/payment.go", confidence: 0.91, estimated_monthly_cost: 340, status: "open", owner: "@platform-team", fingerprint: "ijk789lm", category: "UNUSED_METRIC", created_at: "2026-03-26T14:00:00Z" },
  { id: "f-004", rule_id: "MG-TS-005", severity: "high", message: "Dynamic label in prom-client counter", repository: "api-gateway", file_path: "src/metrics.ts", confidence: 0.88, estimated_monthly_cost: 720, status: "open", owner: "@backend", fingerprint: "nop012qr", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-26T11:00:00Z" },
  { id: "f-005", rule_id: "MG-PY-001", severity: "medium", message: "CloudWatch EMF dimension uses request ID", repository: "user-service", file_path: "metrics/cw.py", confidence: 0.82, estimated_monthly_cost: 220, status: "open", owner: "@backend", fingerprint: "stu345vw", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-25T16:00:00Z" },
  { id: "f-006", rule_id: "MG-GO-001", severity: "medium", message: "gRPC metadata used as metric label", repository: "order-service", file_path: "internal/metrics.go", confidence: 0.76, estimated_monthly_cost: 190, status: "open", owner: "@backend", fingerprint: "xyz678ab", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-25T10:00:00Z" },
  { id: "f-007", rule_id: "MG-GO-001", severity: "critical", message: "Unbounded user_email in Datadog tag", repository: "data-pipeline", file_path: "metrics/dd.go", confidence: 0.96, estimated_monthly_cost: 1100, status: "suppressed", owner: "@data-eng", fingerprint: "cde901fg", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-24T09:00:00Z" },
  { id: "f-008", rule_id: "MG-YAML-003", severity: "low", message: "Grafana dashboard panel with unused metric", repository: "infra-configs", file_path: "dashboards/api.json", confidence: 0.95, estimated_monthly_cost: 30, status: "resolved", owner: "@devops", fingerprint: "hij234kl", category: "UNUSED_METRIC", created_at: "2026-03-23T14:00:00Z" },
];

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function FindingsPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();

  let findings: FindingSummary[] = DEMO_FINDINGS;
  let isDemo = true;
  if (licenseKey) {
    try {
      const result = await fetchFindingsList(licenseKey, { suppressed: true });
      if (result.length > 0) {
        findings = result;
        isDemo = false;
      }
    } catch { /* use demo data */ }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Findings</h1>
        <p className="text-sm text-muted-foreground">
          SARIF findings enriched with DFA engine confidence and FinOps impact scores.
        </p>
      </div>

      {isDemo && (
        <div className="flex items-center gap-3 rounded-lg border border-blue-500/30 bg-blue-950/20 px-4 py-3 text-sm text-blue-300">
          <Info className="h-4 w-4 shrink-0" />
          <p>
            <span className="font-medium">Example data.</span>{" "}
            Upload a scan to see your real findings.
          </p>
        </div>
      )}

      <EnhancedFindingsTable data={findings} />
    </div>
  );
}
