export const dynamic = "force-dynamic";

import { ShieldCheck, ShieldAlert, CheckCircle2, XCircle, Hash, Clock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { safeAuth } from "@/lib/auth-helper";
import { fetchPolicyResults, type PolicyResult } from "@/lib/api";
import { EmptyState } from "@/components/dashboard/empty-state";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function loadResults(licenseKey: string): Promise<PolicyResult[] | null> {
  try {
    return await fetchPolicyResults(licenseKey);
  } catch {
    return null;
  }
}

export default async function PoliciesPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();
  const results = licenseKey ? await loadResults(licenseKey) : null;

  const headerBlock = (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
        <ShieldCheck aria-hidden="true" className="h-6 w-6" />
        Policy Governance
      </h1>
      <p className="text-sm text-muted-foreground mt-1">
        Policy-as-Code evaluation results from{" "}
        <code className="text-xs bg-muted px-1 py-0.5 rounded">metricguard-policy.yml</code>
      </p>
    </div>
  );

  if (!licenseKey) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState variant="no-license" pending />
      </div>
    );
  }
  if (!results || results.length === 0) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState previewHref="/preview/policies"
          variant="no-scans"
          title="No policy evaluations yet"
          description={
            <>
              Run{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                metricguard scan . --policy metricguard-policy.yml --upload
              </code>{" "}
              to see your CI gates and cost-budget enforcement here.
            </>
          }
        />
      </div>
    );
  }

  const totalEvals = results.length;
  const passCount = results.filter(r => r.passed).length;
  const failCount = totalEvals - passCount;
  const passRate = totalEvals > 0 ? Math.round((passCount / totalEvals) * 100) : 0;

  return (
    <div className="space-y-6">
      {headerBlock}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPI
          title="Pass Rate"
          value={`${passRate}%`}
          icon={ShieldCheck}
          variant={passRate >= 80 ? "success" : passRate >= 50 ? "warning" : "danger"}
        />
        <KPI title="Total Evaluations" value={totalEvals} icon={Hash} />
        <KPI title="Passed" value={passCount} icon={CheckCircle2} variant="success" />
        <KPI title="Failed" value={failCount} icon={XCircle} variant={failCount > 0 ? "danger" : "default"} />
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
                  className={`rounded-lg border p-4 ${
                    result.passed
                      ? "border-severity-resolved/20 bg-severity-resolved/5"
                      : "border-severity-critical/20 bg-severity-critical/5"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {result.passed ? (
                        <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-severity-resolved" />
                      ) : (
                        <ShieldAlert aria-hidden="true" className="h-5 w-5 text-severity-critical" />
                      )}
                      <div>
                        <p className="font-medium font-mono text-sm">{result.repository}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <Clock aria-hidden="true" className="h-3 w-3 text-muted-foreground" />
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
                        <div key={i} className="rounded border border-severity-critical/10 bg-severity-critical/5 p-2.5 text-sm">
                          <div className="flex items-center gap-2">
                            <XCircle aria-hidden="true" className="h-3.5 w-3.5 text-severity-critical shrink-0" />
                            <span className="text-severity-critical">{v.message}</span>
                          </div>
                          <div className="mt-1 ml-6 flex gap-3 text-xs text-muted-foreground">
                            <span>Rule: <code className="text-foreground">{v.rule}</code></span>
                            {v.threshold && <span>Limit: <code className="text-foreground">{v.threshold}</code></span>}
                            {v.actual && <span>Actual: <code className="text-severity-critical">{v.actual}</code></span>}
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
