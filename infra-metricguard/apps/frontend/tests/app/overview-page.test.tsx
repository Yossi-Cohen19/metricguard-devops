import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll } from "vitest";

// jsdom has no ResizeObserver — recharts (cost-impact-chart, scan-trend-chart,
// severity-donut) relies on it. Stub before any module imports recharts.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  };
});

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    fetchOverview: vi.fn().mockResolvedValue({
      total_scans: 1284, open_findings_count: 47, resolved_findings_count: 219,
      team_count: 6, suppressed_count: 3, total_estimated_cost: 8400,
      open_cost_withheld_count: 0, open_cost_unknown_count: 0,
      potential_savings: 6000, resolved_savings: 1200, policy_pass_rate: 0.87,
    }),
    fetchTimeline: vi.fn().mockResolvedValue([
      {
        date: "2026-08-01",
        total_cost: 1250,
        open_findings: 3,
        open_cost_withheld_count: 0,
        open_cost_unknown_count: 0,
        resolved_findings: 99,
        suppressed_count: 4,
      },
    ]),
    fetchByRepository: vi.fn().mockResolvedValue([]),
    fetchFindingsList: vi.fn().mockResolvedValue([
      { id: "f_42", severity: "critical", repository: "acme-platform",
        file_path: "billing/handlers.go", line_number: 234, rule_id: "MG-GO-SSA-PARAM",
        monthly_cost: 8400, confidence: 0.95, code_snippet: "metrics.With(user.ID)",
        variable_name: "user.ID", ssa_trace: "user.ID → labels.user_id → [∞ cardinality]",
      },
    ]),
    fetchOrgSettings: vi.fn().mockResolvedValue({ scale_profile: {} }),
    getOrgLicenseKey: vi.fn().mockResolvedValue("mg_test_123"),
  };
});
vi.mock("@/lib/api-server", () => ({
  getOrgLicenseKey: vi.fn().mockResolvedValue("mg_test_123"),
}));
vi.mock("@/lib/auth-helper", () => ({ safeAuth: vi.fn().mockResolvedValue(null) }));
vi.mock("@/app/(dashboard)/overview/overview-dynamic-charts.client", () => ({
  FinopsDebtTimeline: ({ data }: { data: unknown[] }) => (
    <output data-testid="overview-cost-timeline">{JSON.stringify(data)}</output>
  ),
  SeverityDonut: () => <div data-testid="severity-donut" />,
  FindingsTrend: () => <div data-testid="findings-trend" />,
  ActivityFeed: () => <div data-testid="activity-feed" />,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/overview",
  useSearchParams: () => new URLSearchParams(),
}));
// HeroData is an async server component; jsdom + the test runner don't
// resolve async children, which makes Suspense keep the fallback mounted —
// exactly what the integration test asserts. We mock it to a component that
// suspends forever (throws a never-resolving promise) so React stays on the
// HeroSkeleton fallback for the entire test render.
vi.mock("@/app/(dashboard)/overview/_hero-data", () => ({
  HeroData: () => {
    throw new Promise<void>(() => { /* never resolves — keeps Suspense pending */ });
  },
}));

import OverviewPage from "@/app/(dashboard)/overview/page";

describe("OverviewPage (Increment 4)", () => {
  it("renders hero skeleton via Suspense fallback, then RiskStrip + KpiStrip", async () => {
    const ui = await OverviewPage();
    const { container } = render(ui);
    // "Risk Grade" appears in both the new RiskStrip header and the legacy
    // SecurityScore caption — both intentional; assert at least one exists.
    expect(screen.getAllByText(/risk grade/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/uploaded scans/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("status", { name: /loading hero finding/i })).toBeInTheDocument();
    expect(container.querySelector('[data-testid="overview-section-cost-hotspot-treemap"]')).toBeNull();
    expect(screen.queryByText("Cost Hotspot")).not.toBeInTheDocument();
    const costTimeline = screen.getByTestId('overview-cost-timeline');
    expect(costTimeline).toHaveTextContent('"totalCost":1250');
    expect(costTimeline).toHaveTextContent('"findingCount":3');
    expect(costTimeline).not.toHaveTextContent('99');
    expect(screen.queryByTestId('overview-cost-trend-unavailable')).not.toBeInTheDocument();
    expect(screen.getByText(/not point-in-time posture/i)).toBeInTheDocument();
  });

  it("exports experimental_ppr = true for PPR opt-in", async () => {
    const mod = await import("@/app/(dashboard)/overview/page");
    expect(mod.experimental_ppr).toBe(true);
  });

  it("does NOT export dynamic = 'force-dynamic' (would defeat PPR)", async () => {
    const mod = await import("@/app/(dashboard)/overview/page");
    const dynamic = "dynamic" in mod ? mod.dynamic : undefined;
    expect(dynamic).not.toBe("force-dynamic");
  });
});
