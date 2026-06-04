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

import { ShieldCheck, ShieldAlert, CheckCircle2, XCircle, Hash, Clock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { safeAuth } from "@/lib/auth-helper";
import { fetchPolicyResults, type PolicyResult } from "@/lib/api";
import { EmptyState } from "@/components/dashboard/empty-state";
import { deriveDrift } from "@/lib/policies/derive-drift";
import { getDemoMode } from "@/lib/demo-mode/get-demo-mode";
import { DriftRibbonWrapper } from "@/components/dashboard/policies/drift-ribbon-wrapper.client";
import { ScopeMatrixCard } from "@/components/dashboard/policies/scope-matrix-card";
import { PolicySourcePanel } from "@/components/dashboard/policies/policy-source-panel.client";
import { PolicyEmptyState } from "@/components/dashboard/policies/policy-empty-state.client";
import { PolicyTemplateGallery } from "@/components/dashboard/policies/policy-template-gallery";
import { ViolationToFindingsBridge } from "@/components/dashboard/policies/violation-to-findings-bridge";
import type { DriftEvent } from "@/components/dashboard/policies/policy-drift-ribbon.client";
import { getPoliciesFixture } from "@/lib/policies/fixtures";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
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
  await safeAuth();

  // Parallelize: license read + demo-mode cookie are independent. Results
  // depend on license, so it joins after.
  const [licenseKey, demoMode] = await Promise.all([getLicenseKey(), getDemoMode()]);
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

      {/* Active policy source viewer (demoMode-aware). */}
      {active && (
        <PolicySourcePanel
          policyBody={active.body}
          policyHash={active.hash}
          demoMode={demoMode}
        />
      )}

      {/* Evaluation History */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Evaluation History</CardTitle>
          <CardDescription>Recent policy checks from CI/CD scans</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {workingResults.map((result) => {
              const violations = result.violations || [];
              return (
                <div
                  key={result.id}
                  className={`rounded-lg border p-4 ${
                    result.passed
                      ? "border-[var(--mg-ok)]/20 bg-[var(--mg-ok)]/5"
                      : "border-[var(--mg-danger)]/20 bg-[var(--mg-danger)]/5"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {result.passed ? (
                        <CheckCircle2
                          aria-hidden="true"
                          className="h-5 w-5 text-[var(--mg-ok)]"
                        />
                      ) : (
                        <ShieldAlert
                          aria-hidden="true"
                          className="h-5 w-5 text-[var(--mg-danger)]"
                        />
                      )}
                      <div>
                        <p className="font-medium font-mono text-sm">{result.repository}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <Clock
                            aria-hidden="true"
                            className="h-3 w-3 text-muted-foreground"
                          />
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

                  {/* Violations + per-violation deep link into /findings. */}
                  {violations.length > 0 && (
                    <div className="mt-3 space-y-2 ml-8">
                      {violations.map((v, i) => (
                        <div
                          key={i}
                          className="rounded border border-[var(--mg-danger)]/10 bg-[var(--mg-danger)]/5 p-2.5 text-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <XCircle
                                aria-hidden="true"
                                className="h-3.5 w-3.5 text-[var(--mg-danger)] shrink-0"
                              />
                              <span className="text-[var(--mg-danger)]">{v.message}</span>
                            </div>
                            <ViolationToFindingsBridge
                              repository={result.repository}
                              violation={v}
                            />
                          </div>
                          <div className="mt-1 ml-6 flex gap-3 text-xs text-muted-foreground">
                            <span>
                              Rule: <code className="text-foreground">{v.rule}</code>
                            </span>
                            {v.threshold && (
                              <span>
                                Limit:{" "}
                                <code className="text-foreground">{v.threshold}</code>
                              </span>
                            )}
                            {v.actual && (
                              <span>
                                Actual:{" "}
                                <code className="text-[var(--mg-danger)]">{v.actual}</code>
                              </span>
                            )}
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
