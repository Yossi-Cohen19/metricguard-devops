// Public preview of the Findings page — sample SARIF findings.
import Link from "next/link";
import { ArrowRight, Shield } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FindingsTabs } from "@/components/dashboard/findings-tabs";
import type { FindingSummary } from "@/lib/api";

export const metadata = {
  title: "MetricGuard — Findings Preview",
  description: "Sample cardinality findings with FinOps impact scores.",
  robots: { index: false, follow: false },
};

const findings: FindingSummary[] = [
  { id: "f-001", rule_id: "MG-GO-001", severity: "critical", message: "Prometheus metric uses unbounded label 'user_id'", repository: "billing-service", file_path: "internal/metrics/prometheus.go", confidence: 0.94, estimated_monthly_cost: 1420, status: "open", owner: "@platform-team", fingerprint: "abc123de", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-27T10:00:00Z" },
  { id: "f-002", rule_id: "MG-GO-003", severity: "critical", message: "OpenTelemetry span attribute 'db.statement' contains raw SQL", repository: "data-pipeline", file_path: "internal/db/tracing.go", confidence: 0.89, estimated_monthly_cost: 890, status: "open", owner: "@data-eng", fingerprint: "def456gh", category: "UNBOUNDED_TAG", created_at: "2026-03-27T09:30:00Z" },
  { id: "f-003", rule_id: "MG-GO-002", severity: "high", message: "Metric registered but never observed", repository: "billing-service", file_path: "internal/metrics/payment.go", confidence: 0.91, estimated_monthly_cost: 340, status: "open", owner: "@platform-team", fingerprint: "ijk789lm", category: "UNUSED_METRIC", created_at: "2026-03-26T14:00:00Z" },
  { id: "f-004", rule_id: "MG-TS-005", severity: "high", message: "Dynamic label in prom-client counter", repository: "api-gateway", file_path: "src/metrics.ts", confidence: 0.88, estimated_monthly_cost: 720, status: "open", owner: "@backend", fingerprint: "nop012qr", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-26T11:00:00Z" },
  { id: "f-005", rule_id: "MG-PY-001", severity: "medium", message: "CloudWatch EMF dimension uses request ID", repository: "user-service", file_path: "metrics/cw.py", confidence: 0.82, estimated_monthly_cost: 220, status: "open", owner: "@backend", fingerprint: "stu345vw", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-25T16:00:00Z" },
  { id: "f-006", rule_id: "MG-GO-001", severity: "medium", message: "gRPC metadata used as metric label", repository: "order-service", file_path: "internal/metrics.go", confidence: 0.76, estimated_monthly_cost: 190, status: "open", owner: "@backend", fingerprint: "xyz678ab", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-25T10:00:00Z" },
  { id: "f-007", rule_id: "MG-GO-001", severity: "critical", message: "Unbounded user_email in Datadog tag", repository: "data-pipeline", file_path: "metrics/dd.go", confidence: 0.96, estimated_monthly_cost: 1100, status: "suppressed", owner: "@data-eng", fingerprint: "cde901fg", category: "DYNAMIC_LABEL_VALUE", created_at: "2026-03-24T09:00:00Z" },
  { id: "f-008", rule_id: "MG-YAML-003", severity: "low", message: "Grafana dashboard panel with unused metric", repository: "infra-configs", file_path: "dashboards/api.json", confidence: 0.95, estimated_monthly_cost: 30, status: "resolved", owner: "@devops", fingerprint: "hij234kl", category: "UNUSED_METRIC", created_at: "2026-03-23T14:00:00Z" },
];

export default function PreviewFindingsPage() {
  return (
    <div className="min-h-screen bg-background">
      <div className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-warning">
            <Shield aria-hidden="true" className="h-4 w-4" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-muted-foreground">· sample findings — sign up to scan your own repos.</span>
          </div>
          <Button asChild size="sm" className="gap-2">
            <Link href="/sign-up">
              Get started
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Findings · Preview</h1>
          <p className="text-sm text-muted-foreground">
            SARIF findings enriched with DFA engine confidence and FinOps impact scores.
          </p>
        </div>

        <FindingsTabs data={findings} />

        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <h2 className="text-2xl font-bold tracking-tight">Find your own cardinality bombs</h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              Run <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">metricguard scan . --upload</code>{" "}
              and findings populate here in seconds. 22 languages, 5 SSA engines, 1,984 rules.
            </p>
            <Button asChild size="lg" className="gap-2">
              <Link href="/sign-up">
                Get started
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
