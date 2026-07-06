export const dynamic = "force-dynamic";

import { safeAuth } from "@/lib/auth-helper";
import { fetchFindingsList, fetchOrgSettings, type FindingSummary, type OrgScaleProfile } from "@/lib/api";
import { withResolvedImpact } from "@/lib/impact-methodology";
import { FindingsTabs } from "@/components/dashboard/findings-tabs";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ServiceUnavailable } from "@/components/dashboard/service-unavailable";
import { TopOfBacklogRail } from "@/components/findings/top-of-backlog-rail";
import { FindingsHeader } from "@/components/findings/findings-header";
import { FindingsEmptyGhostRail } from "@/components/findings/findings-empty-ghost-rail";
import { FindingsFirstScanPanel } from "@/components/findings/findings-first-scan-panel";
import { RecentScansTimeline } from "@/components/findings/recent-scans-timeline";

type FindingsSearchParams = {
  repository?: string | string[];
  finding_ids?: string | string[];
};

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parseFindingIds(value: string | string[] | undefined): string[] | undefined {
  const raw = firstParam(value);
  if (!raw) return undefined;
  const ids = raw.split(",").map((id) => id.trim()).filter(Boolean);
  return ids.length > 0 ? ids : undefined;
}

async function loadFindings(
  licenseKey: string,
  filters: FindingsSearchParams = {},
): Promise<FindingSummary[] | null> {
  try {
    return await fetchFindingsList(licenseKey, {
      status: "open",
      repository: firstParam(filters.repository),
      finding_ids: parseFindingIds(filters.finding_ids),
      sort: "cost",
      allPages: true,
    });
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

async function loadScaleProfile(licenseKey: string): Promise<OrgScaleProfile> {
  try {
    const settings = await fetchOrgSettings(licenseKey);
    return settings.scale_profile ?? {};
  } catch {
    return {};
  }
}

export default async function FindingsPage({
  searchParams,
}: {
  searchParams?: Promise<FindingsSearchParams>;
}) {
  // Top-level try/catch — anything that escapes safeAuth, the data loaders,
  // OR the server-render of <TopOfBacklogRail>/<FindingsTabs> degrades to
  // the no-scans EmptyState instead of tripping (dashboard)/error.tsx.
  try {
    await safeAuth();
    const params = (await searchParams) ?? {};
    const licenseKey = await getLicenseKey();
    const [rawFindings, scaleProfile] = licenseKey
      ? await Promise.all([loadFindings(licenseKey, params), loadScaleProfile(licenseKey)])
      : [null, {} as OrgScaleProfile];
    const findings = rawFindings?.map((finding) => withResolvedImpact(finding, scaleProfile)) ?? rawFindings;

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
          <FindingsEmptyGhostRail />
          <FindingsFirstScanPanel />
          {/* Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity
              supporting widget. Renders below the activation panel so the
              above-the-fold density matches /overview and /teams. */}
          <RecentScansTimeline scans={[]} />
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <FindingsHeader findings={findings} />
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
