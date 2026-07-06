// Public preview of the Policy Governance page.
import Link from "next/link";
import { ArrowRight, ShieldCheck, ShieldAlert, CheckCircle2, XCircle, Hash, Clock, Shield } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const metadata = {
  title: "MetricGuard — Policy Governance Preview",
  description: "Sample CI gate + cost-budget enforcement results.",
  robots: { index: false, follow: false },
};

const results = [
  {
    id: "1", repository: "payments-ledger", policy_hash: "abc123",
    passed: true, violations: [], evaluated_at: "2026-03-27T10:00:00Z",
  },
  {
    id: "2", repository: "telemetry-ingest", policy_hash: "abc123",
    passed: false,
    violations: [
      { rule: "max_cost_per_pr_usd", message: "PR exceeds $500/mo cost budget", threshold: "500", actual: "1420" },
      { rule: "fail_on", message: "Critical findings detected", threshold: "high", actual: "critical" },
    ],
    evaluated_at: "2026-03-26T14:30:00Z",
  },
  {
    id: "3", repository: "identity-api", policy_hash: "abc123",
    passed: true, violations: [], evaluated_at: "2026-03-25T09:15:00Z",
  },
  {
    id: "4", repository: "edge-router", policy_hash: "def456",
    passed: false,
    violations: [{ rule: "max_new_findings", message: "PR introduces 8 new findings (limit: 5)", threshold: "5", actual: "8" }],
    evaluated_at: "2026-03-24T16:45:00Z",
  },
];

export default function PreviewPoliciesPage() {
  const passCount = results.filter(r => r.passed).length;
  const failCount = results.length - passCount;
  const passRate = results.length > 0 ? Math.round((passCount / results.length) * 100) : 0;

  return (
    <div className="min-h-screen bg-background">
      <div className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-warning">
            <Shield aria-hidden="true" className="h-4 w-4" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-muted-foreground">· sample data — sign up to enforce your own policy.</span>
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
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <ShieldCheck aria-hidden="true" className="h-6 w-6" />
            Policy Governance · Preview
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Policy-as-Code evaluation results from{" "}
            <code className="text-xs bg-muted px-1 py-0.5 rounded">metricguard-policy.yml</code>
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI title="Pass Rate" value={`${passRate}%`} icon={ShieldCheck} variant={passRate >= 80 ? "success" : passRate >= 50 ? "warning" : "danger"} />
          <KPI title="Total Evaluations" value={results.length} icon={Hash} />
          <KPI title="Passed" value={passCount} icon={CheckCircle2} variant="success" />
          <KPI title="Failed" value={failCount} icon={XCircle} variant={failCount > 0 ? "danger" : "default"} />
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Evaluation History</CardTitle>
            <CardDescription>Recent policy checks from CI/CD scans</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {results.map((r) => (
                <div
                  key={r.id}
                  className={`rounded-lg border p-4 ${
                    r.passed ? "border-severity-resolved/20 bg-severity-resolved/5" : "border-severity-critical/20 bg-severity-critical/5"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {r.passed ? (
                        <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-severity-resolved" />
                      ) : (
                        <ShieldAlert aria-hidden="true" className="h-5 w-5 text-severity-critical" />
                      )}
                      <div>
                        <p className="font-medium font-mono text-sm">{r.repository}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <Clock aria-hidden="true" className="h-3 w-3 text-muted-foreground" />
                          <span className="text-xs text-muted-foreground">
                            {new Date(r.evaluated_at).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-muted-foreground">policy: {r.policy_hash.slice(0, 8)}</span>
                      <Badge variant={r.passed ? "success" : "destructive"}>
                        {r.passed ? "PASSED" : "FAILED"}
                      </Badge>
                    </div>
                  </div>
                  {r.violations.length > 0 && (
                    <div className="mt-3 space-y-2 ml-8">
                      {r.violations.map((v, i) => (
                        <div key={i} className="rounded border border-severity-critical/10 bg-severity-critical/5 p-2.5 text-sm">
                          <div className="flex items-center gap-2">
                            <XCircle aria-hidden="true" className="h-3.5 w-3.5 text-severity-critical shrink-0" />
                            <span className="text-severity-critical">{v.message}</span>
                          </div>
                          <div className="mt-1 ml-6 flex gap-3 text-xs text-muted-foreground">
                            <span>Rule: <code className="text-foreground">{v.rule}</code></span>
                            <span>Limit: <code className="text-foreground">{v.threshold}</code></span>
                            <span>Actual: <code className="text-severity-critical">{v.actual}</code></span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <h2 className="text-2xl font-bold tracking-tight">Enforce your own FinOps policy</h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              Drop a <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">metricguard-policy.yml</code> in
              your repo and run{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">metricguard scan . --policy ...</code>{" "}
              in CI.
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
