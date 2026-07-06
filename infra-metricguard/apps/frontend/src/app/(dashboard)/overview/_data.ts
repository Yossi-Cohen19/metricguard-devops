import {
  fetchOverview, fetchTimeline, fetchFindingsList,
  type FinOpsOverview, type TimelinePoint, type FindingSummary,
} from "@/lib/api";

export interface OverviewData {
  overview: FinOpsOverview;
  timeline: TimelinePoint[];
  findings: FindingSummary[];
}

export async function loadOverviewData(licenseKey: string): Promise<OverviewData> {
  const [overview, timeline, findings] = await Promise.all([
    fetchOverview(licenseKey),
    fetchTimeline(licenseKey, 30),
    fetchFindingsList(licenseKey, { status: "open", sort: "cost", allPages: true }),
  ]);
  return { overview, timeline, findings };
}
