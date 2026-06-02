export const dynamic = "force-dynamic";

import { safeAuth } from "@/lib/auth-helper";
import { fetchFindingsList, type FindingSummary } from "@/lib/api";
import { FindingsTabs } from "@/components/dashboard/findings-tabs";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ServiceUnavailable } from "@/components/dashboard/service-unavailable";
import { TopOfBacklogRail } from "@/components/findings/top-of-backlog-rail";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function loadFindings(licenseKey: string): Promise<FindingSummary[] | null> {
  try {
    return await fetchFindingsList(licenseKey, { suppressed: true });
  } catch (err) {
    // Audit batch rank=30 — structured fallback line so the outage is
    // visible in pod stdout. The page now distinguishes a thrown
    // fetch (null) from an empty successful response ([]) — the former
    // renders <ServiceUnavailable/>, the latter keeps the EmptyState.
    // eslint-disable-next-line no-console
    console.error(
      "[dashboard:findings] render fallback",
      JSON.stringify({
        route: "/findings",
        loader: "loadFindings",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return null;
  }
}

// Render the header in a function so the catch-all fallback below stays
// identical to the success path — same h1/p shape means zero CLS when the
// page falls back.
function FindingsHeader() {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Findings</h1>
      <p className="text-sm text-muted-foreground">
        SARIF findings enriched with DFA engine confidence and FinOps impact scores.
      </p>
    </div>
  );
}

export default async function FindingsPage() {
  // Top-level try/catch — anything that escapes safeAuth, the data loaders,
  // OR the server-render of <TopOfBacklogRail>/<FindingsTabs> degrades to
  // the no-scans EmptyState instead of tripping (dashboard)/error.tsx.
  try {
    await safeAuth();
    const licenseKey = await getLicenseKey();
    const findings = licenseKey ? await loadFindings(licenseKey) : null;

    if (!licenseKey) {
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <EmptyState variant="no-license" pending />
        </div>
      );
    }
    // Audit batch rank=30 — distinguish loader-throw (findings === null)
    // from explicit empty-success ([]). The pre-fix shape conflated both
    // into EmptyState, hiding outages behind a "no findings yet" frame.
    if (findings === null) {
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <ServiceUnavailable surface="Findings" />
        </div>
      );
    }
    if (findings.length === 0) {
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <EmptyState variant="no-scans" previewHref="/preview/findings" />
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <FindingsHeader />
        <TopOfBacklogRail findings={findings} />
        <FindingsTabs data={findings} licenseKey={licenseKey} />
      </div>
    );
  } catch (err) {
    // Audit batch rank=30 — render the outage banner, not an EmptyState,
    // and log a structured stdout line so the catch is visible in logs.
    // eslint-disable-next-line no-console
    console.error(
      "[dashboard:findings] render fallback",
      JSON.stringify({
        route: "/findings",
        loader: "render",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return (
      <div className="space-y-6">
        <FindingsHeader />
        <ServiceUnavailable surface="Findings" />
      </div>
    );
  }
}
