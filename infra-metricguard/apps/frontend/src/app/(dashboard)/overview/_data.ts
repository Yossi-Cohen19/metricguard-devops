import {
  fetchOverview, fetchTimeline, fetchByRepository, fetchFindingsList,
  type FinOpsOverview, type TimelinePoint, type RepositoryCost, type FindingSummary,
} from "@/lib/api";

export interface OverviewData {
  overview: FinOpsOverview;
  timeline: TimelinePoint[];
  repos: RepositoryCost[];
  findings: FindingSummary[];
}

export async function loadOverviewData(licenseKey: string): Promise<OverviewData> {
  const [overview, timeline, repos, findings] = await Promise.all([
    fetchOverview(licenseKey),
    fetchTimeline(licenseKey, 30),
    fetchByRepository(licenseKey),
    fetchFindingsList(licenseKey, { status: "open", sort: "cost", allPages: true }),
  ]);
  return { overview, timeline, repos, findings };
}
