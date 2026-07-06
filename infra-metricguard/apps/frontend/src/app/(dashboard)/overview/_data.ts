import {
  fetchOverview, fetchTimeline, fetchFindingsList, fetchOrgSettings,
  type FinOpsOverview, type TimelinePoint, type FindingSummary,
} from "@/lib/api";
import { withResolvedImpact } from "@/lib/impact-methodology";

export interface OverviewData {
  overview: FinOpsOverview;
  timeline: TimelinePoint[];
  findings: FindingSummary[];
}

export async function loadOverviewData(licenseKey: string): Promise<OverviewData> {
  const [overview, timeline, rawFindings, settings] = await Promise.all([
    fetchOverview(licenseKey),
    fetchTimeline(licenseKey, 30),
    fetchFindingsList(licenseKey, { status: "open", sort: "cost", allPages: true }),
    fetchOrgSettings(licenseKey).catch(() => ({ scale_profile: {} })),
  ]);
  const findings = rawFindings.map((finding) => withResolvedImpact(finding, settings.scale_profile ?? {}));
  const total = findings.reduce((sum, finding) => sum + (finding.estimated_monthly_cost ?? 0), 0);
  return {
    overview: {
      ...overview,
      total_estimated_cost: total,
      potential_savings: total,
    },
    timeline,
    findings,
  };
}
