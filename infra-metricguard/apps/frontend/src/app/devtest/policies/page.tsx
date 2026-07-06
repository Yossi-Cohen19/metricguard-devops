import { notFound } from "next/navigation";
import { CheckCircle2, Hash, ShieldCheck, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { PolicyEmptyState } from "@/components/dashboard/policies/policy-empty-state.client";
import { PolicyEvaluationHistory } from "@/components/dashboard/policies/policy-evaluation-history.client";
import { ScopeMatrixCard } from "@/components/dashboard/policies/scope-matrix-card";
import { getPoliciesFixture } from "@/lib/policies/fixtures";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

export default async function DevtestPoliciesPage({
  searchParams,
}: {
  searchParams: Promise<{ scenario?: string }>;
}) {
  if (!isDevtestAccessible()) notFound();
  const { scenario = "populated" } = await searchParams;
  const results = scenario === "empty" ? [] : getPoliciesFixture();
  const totalEvals = results.length;
  const passCount = results.filter((result) => result.passed).length;
  const failCount = totalEvals - passCount;
  const passRate = totalEvals > 0 ? Math.round((passCount / totalEvals) * 100) : 0;

  return (
    <main className="min-h-screen bg-background p-6 text-foreground">
      <div className="mx-auto max-w-7xl space-y-6">
        <div>
          <p className="mb-2 text-xs uppercase tracking-widest text-muted-foreground">
            Policy as Code
          </p>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <ShieldCheck aria-hidden="true" className="h-6 w-6" />
            Policy Governance
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Devtest fixture for policy evaluation history screenshot review.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI
            title="Pass Rate"
            value={`${passRate}%`}
            icon={ShieldCheck}
            variant={passRate >= 80 ? "success" : passRate >= 50 ? "warning" : "danger"}
          />
          <KPI title="Total Evaluations" value={totalEvals} icon={Hash} />
          <KPI title="Passed" value={passCount} icon={CheckCircle2} variant="success" />
          <KPI
            title="Failed"
            value={failCount}
            icon={XCircle}
            variant={failCount > 0 ? "danger" : "default"}
          />
        </div>

        {results.length === 0 ? <PolicyEmptyState /> : <ScopeMatrixCard results={results} />}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Evaluation History</CardTitle>
            <CardDescription>Recent policy checks from CI/CD scans</CardDescription>
          </CardHeader>
          <CardContent>
            <PolicyEvaluationHistory results={results} canClearHistory={results.length > 0} />
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
