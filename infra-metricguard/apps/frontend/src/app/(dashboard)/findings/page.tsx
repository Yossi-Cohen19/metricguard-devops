export const dynamic = "force-dynamic";

import Link from "next/link";
import { safeAuth } from "@/lib/auth-helper";
import {
  ApiResponseError,
  fetchFindingsList,
  fetchOrgSettings,
  fetchRecentReports,
  type FindingSummary,
  type OrgScaleProfile,
  type RecentReportSummary,
} from "@/lib/api";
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

type FindingsData = {
  kind: "ok";
  findings: FindingSummary[];
} | {
  kind: "authorization";
} | {
  kind: "unavailable";
};

type RecentReportsData = {
  kind: "ok";
  reports: RecentReportSummary[];
} | {
  kind: "unavailable";
};

async function loadFindingsData(
  licenseKey: string,
  filters: FindingsSearchParams = {},
): Promise<FindingsData> {
  try {
    const findings = await fetchFindingsList(licenseKey, {
      status: "open",
      repository: firstParam(filters.repository),
      finding_ids: parseFindingIds(filters.finding_ids),
      sort: "cost",
      allPages: true,
    });
    return { kind: "ok", findings };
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
        loader: "loadFindingsData",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    if (err instanceof ApiResponseError && (err.status === 401 || err.status === 403)) {
      return { kind: "authorization" };
    }
    return { kind: "unavailable" };
  }
}

async function loadRecentReportsData(licenseKey: string): Promise<RecentReportsData> {
  try {
    return { kind: "ok", reports: await fetchRecentReports(licenseKey) };
  } catch (err) {
    // Recent uploads supplement the Findings table. A failure here must not
    // hide findings that the primary request already loaded successfully.
    // eslint-disable-next-line no-console
    console.error(
      "[dashboard:findings] recent uploads unavailable",
      JSON.stringify({
        route: "/findings",
        loader: "loadRecentReportsData",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return { kind: "unavailable" };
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
    if (!licenseKey) {
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <EmptyState variant="no-license" pending />
        </div>
      );
    }

    const [data, recentReportsData] = await Promise.all([
      loadFindingsData(licenseKey, params),
      loadRecentReportsData(licenseKey),
    ]);
    if (data.kind === "authorization") {
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <EmptyState
            variant="no-license"
            pending
            title="License access needs attention"
            description={(
              <>
                We could not authorize this organization&apos;s license. Check the key in{" "}
                <Link className="underline" href="/settings#license-key">Settings</Link>{" "}
                or email{" "}
                <a className="underline" href="mailto:support@metricguard.io">
                  support@metricguard.io
                </a>
                .
              </>
            )}
          />
        </div>
      );
    }
    if (data.kind === "unavailable") {
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <ServiceUnavailable surface="Findings" />
        </div>
      );
    }

    const scaleProfile = await loadScaleProfile(licenseKey);
    const findings = data.findings.map((finding) => withResolvedImpact(finding, scaleProfile));
    if (recentReportsData.kind === "unavailable") {
      if (findings.length === 0) {
        return (
          <div className="space-y-6">
            <FindingsHeader />
            <RecentScansTimeline unavailable />
          </div>
        );
      }
      return (
        <div className="space-y-6">
          <FindingsHeader findings={findings} />
          <TopOfBacklogRail findings={findings} />
          <FindingsTabs data={findings} licenseKey={licenseKey} />
          <RecentScansTimeline unavailable />
        </div>
      );
    }

    const reports = recentReportsData.reports;
    if (findings.length === 0) {
      if (reports.length > 0) {
        return (
          <div className="space-y-6">
            <FindingsHeader />
            <RecentScansTimeline scans={reports} />
          </div>
        );
      }
      return (
        <div className="space-y-6">
          <FindingsHeader />
          <FindingsEmptyGhostRail />
          <FindingsFirstScanPanel />
          <RecentScansTimeline scans={[]} />
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <FindingsHeader findings={findings} />
        <TopOfBacklogRail findings={findings} />
        <FindingsTabs data={findings} licenseKey={licenseKey} />
        <RecentScansTimeline scans={reports} />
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
