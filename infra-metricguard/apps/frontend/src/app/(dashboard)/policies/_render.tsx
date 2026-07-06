// Plan 4 Phase 2 Task 10.x — /policies render helper extracted from page.tsx.
//
// Next.js 15 Page modules only allow a small allowlist of named exports
// (`default`, `metadata`, `generateMetadata`, `generateStaticParams`,
// `runtime`, `dynamic`, `revalidate`, …). Arbitrary named exports like
// `renderPoliciesPage` block `next build`'s typed-route checker.
//
// Files prefixed with `_` inside an app route segment are ignored by the
// router (Next ignores `_render.tsx`, `_lib/*`, etc.), so this module is
// safe to host the render body. `page.tsx` re-imports `renderPoliciesPage`
// and calls it from its default export. Tests import directly from here.

import { ShieldCheck, CheckCircle2, XCircle, Hash } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { safeAuth } from "@/lib/auth-helper";
import { fetchPolicyResults, type PolicyResult } from "@/lib/api";
import { EmptyState } from "@/components/dashboard/empty-state";
import { deriveDrift } from "@/lib/policies/derive-drift";
import { DriftRibbonWrapper } from "@/components/dashboard/policies/drift-ribbon-wrapper.client";
import { ScopeMatrixCard } from "@/components/dashboard/policies/scope-matrix-card";
import { PolicySourcePanel } from "@/components/dashboard/policies/policy-source-panel.client";
import { PolicyEmptyState } from "@/components/dashboard/policies/policy-empty-state.client";
import { PolicyTemplateGallery } from "@/components/dashboard/policies/policy-template-gallery";
import { PolicyEvaluationHistory } from "@/components/dashboard/policies/policy-evaluation-history.client";
import type { DriftEvent } from "@/components/dashboard/policies/policy-drift-ribbon.client";
import { getPoliciesFixture } from "@/lib/policies/fixtures";
import { hasPermission } from "@/lib/roles";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function loadResults(licenseKey: string): Promise<PolicyResult[]> {
  return fetchPolicyResults(licenseKey);
}

/**
 * Pick the canonical "active" policy for the source-panel anchor: the most
 * recent evaluation that carries a `policy_body`. Falls back to the most
 * recent evaluation overall when no row has a body — the panel will render
 * its hash-only degraded view.
 */
function pickActivePolicy(
  results: PolicyResult[],
): { hash: string; body: string | undefined } | null {
  if (results.length === 0) return null;
  const sorted = [...results].sort(
    (a, b) => new Date(b.evaluated_at).getTime() - new Date(a.evaluated_at).getTime(),
  );
  const withBody = sorted.find((r) => typeof r.policy_body === "string" && r.policy_body.length > 0);
  if (withBody) return { hash: withBody.policy_hash, body: withBody.policy_body };
  return { hash: sorted[0]!.policy_hash, body: undefined };
}

export function PoliciesHeader() {
  return (
    <div>
      {/*
        Plan 4 Phase 3 C-7 / Task 9.1 — Bold-Editorial eyebrow.
        Matches the "POLICY AS CODE" / "FINOPS · TEAMS" eyebrow pattern used
        on the other dashboard surfaces and the marketing landing. Renders
        before the H1 so the page reads as deliberately composed rather than
        utility-app generic.
      */}
      <p className="text-xs uppercase tracking-widest text-muted-foreground mb-2">
        Policy as Code
      </p>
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
}

export async function renderPoliciesPage() {
  const auth = await safeAuth();
  const canClearPolicyHistory = !!auth?.orgRole && hasPermission(auth.orgRole, "settings:manage");

  const licenseKey = await getLicenseKey();
  const results = licenseKey ? await loadResults(licenseKey) : null;

  if (!licenseKey) {
    return (
      <div className="space-y-6">
        <PoliciesHeader />
        <EmptyState variant="no-license" pending />
      </div>
    );
  }

  // Plan 4 Phase 2 Task 9.3 — dev-only fixture fallback. When upstream returns
  // zero rows in NODE_ENV=development, substitute the canonical Task 9.2
  // fixture so the dashboard renders all four Spec 2 §6.2 surfaces on first
  // paint without a live SaaS round-trip. In production this branch is inert:
  // empty upstream still falls through to <PolicyEmptyState />, preserving
  // byte-identical behavior for paying tenants.
  let workingResults = results ?? [];
  if (workingResults.length === 0 && process.env.NODE_ENV === "development") {
    workingResults = getPoliciesFixture();
  }

  if (workingResults.length === 0) {
    return (
      <div className="space-y-6">
        <PoliciesHeader />
        <PolicyEmptyState />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Evaluation History</CardTitle>
            <CardDescription>Recent policy checks from CI/CD scans</CardDescription>
          </CardHeader>
          <CardContent>
            <PolicyEvaluationHistory results={[]} canClearHistory={false} />
          </CardContent>
        </Card>
        {/* Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity. */}
        <PolicyTemplateGallery />
      </div>
    );
  }

  const totalEvals = workingResults.length;
  const passCount = workingResults.filter((r) => r.passed).length;
  const failCount = totalEvals - passCount;
  const passRate = totalEvals > 0 ? Math.round((passCount / totalEvals) * 100) : 0;

  // Derive drift events server-side from the full evaluation series. The
  // ribbon shows the most recent change per repo (newest first).
  const driftEntries = deriveDrift(workingResults);
  const driftEvents: DriftEvent[] = driftEntries.map((e) => ({ ...e }));

  const active = pickActivePolicy(workingResults);

  return (
    <div className="space-y-6">
      <PoliciesHeader />

      {driftEvents.length > 0 && <DriftRibbonWrapper events={driftEvents} />}

      {/* Summary KPIs */}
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

      {/* Scope pass/fail matrix (RSC card; rows are client islands for hover). */}
      <ScopeMatrixCard results={workingResults} />

      {/* Active policy source viewer. */}
      {active && (
        <PolicySourcePanel
          policyBody={active.body}
          policyHash={active.hash}
        />
      )}

      {/* Evaluation History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Evaluation History</CardTitle>
          <CardDescription>Recent policy checks from CI/CD scans</CardDescription>
        </CardHeader>
        <CardContent>
          <PolicyEvaluationHistory
            results={workingResults}
            canClearHistory={canClearPolicyHistory}
          />
        </CardContent>
      </Card>
    </div>
  );
}
