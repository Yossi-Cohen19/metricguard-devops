export const dynamic = "force-dynamic";

import { safeAuth } from "@/lib/auth-helper";
import { fetchFindingsList, type FindingSummary } from "@/lib/api";
import { FindingsTabs } from "@/components/dashboard/findings-tabs";
import { EmptyState } from "@/components/dashboard/empty-state";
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
  } catch {
    return null;
  }
}

export default async function FindingsPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();
  const findings = licenseKey ? await loadFindings(licenseKey) : null;

  const headerBlock = (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">Findings</h1>
      <p className="text-sm text-muted-foreground">
        SARIF findings enriched with DFA engine confidence and FinOps impact scores.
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
  if (!findings || findings.length === 0) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState variant="no-scans" previewHref="/preview/findings" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {headerBlock}
      <TopOfBacklogRail findings={findings} />
      <FindingsTabs data={findings} licenseKey={licenseKey} />
    </div>
  );
}
