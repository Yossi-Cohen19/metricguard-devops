export const dynamic = "force-dynamic";

import { ShieldCheck, ShieldAlert, CheckCircle2, XCircle, Hash, Clock, Info } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { safeAuth } from "@/lib/auth-helper";
import { fetchPolicyResults, type PolicyResult } from "@/lib/api";

const DEMO_RESULTS: PolicyResult[] = [
  {
    id: "1", report_id: "r1", org_id: "org1", policy_hash: "abc123",
    passed: true, violations: [], evaluated_at: "2026-03-27T10:00:00Z", repository: "billing-service",
  },
  {
    id: "2", report_id: "r2", org_id: "org1", policy_hash: "abc123",
    passed: false,
    violations: [
      { rule: "max_cost_per_pr_usd", message: "PR exceeds $500/mo cost budget", threshold: "500", actual: "1420" },
      { rule: "fail_on", message: "Critical findings detected", threshold: "high", actual: "critical" },
    ],
    evaluated_at: "2026-03-26T14:30:00Z", repository: "data-pipeline",
  },
  {
    id: "3", report_id: "r3", org_id: "org1", policy_hash: "abc123",
    passed: true, violations: [], evaluated_at: "2026-03-25T09:15:00Z", repository: "user-service",
  },
  {
    id: "4", report_id: "r4", org_id: "org1", policy_hash: "def456",
    passed: false,
    violations: [
      { rule: "max_new_findings", message: "PR introduces 8 new findings (limit: 5)", threshold: "5", actual: "8" },
    ],
    evaluated_at: "2026-03-24T16:45:00Z", repository: "api-gateway",
  },
];

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function PoliciesPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();

  let results: PolicyResult[] = DEMO_RESULTS;
  let isDemo = true;
  if (licenseKey) {
    try {
      const r = await fetchPolicyResults(licenseKey);
      if (r.length > 0) {
        results = r;
        isDemo = false;
      }
    } catch { /* use demo data */ }
  }

  const totalEvals = results.length;
  const passCount = results.filter(r => r.passed).length;
  const failCount = totalEvals - passCount;
  const passRate = totalEvals > 0 ? Math.round((passCount / totalEvals) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <ShieldCheck className="h-6 w-6" />
          Policy Governance
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Policy-as-Code evaluation results from <code className="text-xs bg-muted px-1 py-0.5 rounded">metricguard-policy.yml</code>
        </p>
      </div>

      {isDemo && (
        <div className="flex items-center gap-3 rounded-lg border border-blue-500/30 bg-blue-950/20 px-4 py-3 text-sm text-blue-300">
          <Info className="h-4 w-4 shrink-0" />
          <p><span className="font-medium">Example data.</span> Upload a scan with <code className="rounded bg-blue-500/10 px-1.5 py-0.5 font-mono text-xs">--policy metricguard-policy.yml</code> to see real results.</p>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Pass Rate</CardTitle>
            <ShieldCheck className="h-4 w-4 text-green-400" />
          </CardHeader>
          <CardContent>
            <div className={`text-3xl font-bold ${passRate >= 80 ? "text-green-400" : passRate >= 50 ? "text-yellow-400" : "text-red-400"}`}>
              {passRate}%
            </div>
          </CardContent>
        </Card>

        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Evaluations</CardTitle>
            <Hash className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalEvals}</div>
          </CardContent>
        </Card>

        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Passed</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-green-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-400">{passCount}</div>
          </CardContent>
        </Card>

        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Failed</CardTitle>
            <XCircle className="h-4 w-4 text-red-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-400">{failCount}</div>
          </CardContent>
        </Card>
      </div>

      {/* Evaluation History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Evaluation History</CardTitle>
          <CardDescription>Recent policy checks from CI/CD scans</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {results.map((result) => {
              const violations = (result.violations as Array<{ rule: string; message: string; threshold?: string; actual?: string }>) || [];
              return (
                <div
                  key={result.id}
                  className={`rounded-lg border p-4 ${result.passed ? "border-green-500/20 bg-green-950/10" : "border-red-500/20 bg-red-950/10"}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {result.passed ? (
                        <CheckCircle2 className="h-5 w-5 text-green-400" />
                      ) : (
                        <ShieldAlert className="h-5 w-5 text-red-400" />
                      )}
                      <div>
                        <p className="font-medium font-mono text-sm">{result.repository}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <Clock className="h-3 w-3 text-muted-foreground" />
                          <span className="text-xs text-muted-foreground">
                            {new Date(result.evaluated_at).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {result.policy_hash && (
                        <span className="text-[10px] font-mono text-muted-foreground">
                          policy: {result.policy_hash.slice(0, 8)}
                        </span>
                      )}
                      <Badge variant={result.passed ? "success" : "destructive"}>
                        {result.passed ? "PASSED" : "FAILED"}
                      </Badge>
                    </div>
                  </div>

                  {/* Violations */}
                  {violations.length > 0 && (
                    <div className="mt-3 space-y-2 ml-8">
                      {violations.map((v, i) => (
                        <div key={i} className="rounded border border-red-500/10 bg-red-950/20 p-2.5 text-sm">
                          <div className="flex items-center gap-2">
                            <XCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
                            <span className="text-red-300">{v.message}</span>
                          </div>
                          <div className="mt-1 ml-5.5 flex gap-3 text-xs text-muted-foreground">
                            <span>Rule: <code className="text-foreground">{v.rule}</code></span>
                            {v.threshold && <span>Limit: <code className="text-foreground">{v.threshold}</code></span>}
                            {v.actual && <span>Actual: <code className="text-red-400">{v.actual}</code></span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
