import type { ReactElement } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminMetrics } from "@/lib/api";

const apiMocks = vi.hoisted(() => ({
  fetchAdminLcflSummary: vi.fn(),
  fetchAdminMetrics: vi.fn(),
  fetchAdminRecentOrgs: vi.fn(),
  fetchAdminScanErrors: vi.fn(),
  fetchAdminStripeDrift: vi.fn(),
  fetchAdminWebhookActivity: vi.fn(),
}));

const authMocks = vi.hoisted(() => ({
  getAdminUserId: vi.fn(),
}));

vi.mock("@/lib/api", () => apiMocks);
vi.mock("@/lib/admin-auth", () => authMocks);
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
}));
vi.mock("@/components/admin/admin-header", () => ({
  AdminHeader: () => <header>Super Admin</header>,
}));
vi.mock("@/components/admin/admin-kpi", () => ({
  AdminKPI: ({ title, value }: { title: string; value: string }) => (
    <section aria-label={title}>{value}</section>
  ),
}));
vi.mock("@/components/admin/coupon-table", () => ({
  CouponTable: () => <div data-testid="coupon-table" />,
}));
vi.mock("@/components/admin/coupon-creator.client", () => ({
  CouponCreator: () => <div data-testid="coupon-creator" />,
}));

import AdminPage from "../page";

const completeMetrics: AdminMetrics = {
  total_orgs: 2,
  total_scans: 12,
  total_users: 3,
  new_orgs_7d: 0,
  new_orgs_30d: 1,
  tier_enterprise: 1,
  tier_credits: 1,
  tier_free_legacy: 0,
  past_due: 0,
  mrr_usd: 250,
  arr_usd: 3000,
  mrr_source: "stripe",
  credit_revenue_all_time_usd: 40,
  credit_revenue_30d_usd: 10,
  total_credits_purchased: 8,
  scans_7d: 2,
  scans_30d: 7,
  active_orgs_30d: 2,
  total_findings: 10,
  open_findings: 4,
  resolved_findings: 2,
  critical_open: 1,
  total_coupon_redemptions: 0,
  credits_granted_by_coupons: 0,
  coupon_breakdown: [],
  total_estimated_waste_usd: 49000,
  open_cost_withheld_count: 0,
  open_cost_unknown_count: 0,
  total_saved_usd: 12000,
  resolved_cost_withheld_count: 0,
  resolved_cost_unknown_count: 0,
  top_orgs: [],
};

async function renderPage(metrics: AdminMetrics = completeMetrics) {
  apiMocks.fetchAdminMetrics.mockResolvedValue(metrics);
  render((await AdminPage()) as ReactElement);
}

beforeEach(() => {
  vi.clearAllMocks();
  authMocks.getAdminUserId.mockResolvedValue("founder-user");
  apiMocks.fetchAdminRecentOrgs.mockResolvedValue([]);
  apiMocks.fetchAdminScanErrors.mockResolvedValue([]);
  apiMocks.fetchAdminStripeDrift.mockResolvedValue(null);
  apiMocks.fetchAdminLcflSummary.mockResolvedValue([]);
  apiMocks.fetchAdminWebhookActivity.mockResolvedValue({
    last_event_at: null,
    recent: [],
    type_histogram_7d: [],
  });
});

afterEach(() => {
  cleanup();
});

describe("Admin monetary coverage markers", () => {
  it("preserves the exact global both-complete hero branch", async () => {
    await renderPage();

    expect(screen.getByTestId("animated-numeral")).toHaveAttribute(
      "aria-label",
      "$49,000",
    );
    expect(screen.getByTestId("finops-debt-caption")).toHaveTextContent(
      "$12,000 of $49,000 resolved → $37,000 in customer savings available",
    );
    expect(screen.queryByTestId("finops-debt-remaining-unavailable")).not.toBeInTheDocument();
  });

  it("preserves an explicitly complete zero aggregate as the original $0 branch", async () => {
    await renderPage({
      ...completeMetrics,
      total_estimated_waste_usd: 0,
      open_findings: 0,
      total_saved_usd: 0,
      resolved_findings: 0,
    });

    expect(screen.getByTestId("animated-numeral")).toHaveAttribute("aria-label", "$0");
    expect(screen.getByTestId("finops-debt-caption")).toHaveTextContent(
      "$0 of $0 resolved → $0 in customer savings available",
    );
    expect(screen.queryByTestId("finops-debt-remaining-unavailable")).not.toBeInTheDocument();
  });

  it("derives open mixed and resolved complete coverage independently", async () => {
    await renderPage({
      ...completeMetrics,
      total_estimated_waste_usd: 400,
      open_findings: 3,
      open_cost_withheld_count: 1,
      open_cost_unknown_count: 1,
      total_saved_usd: 100,
      resolved_findings: 1,
    });

    expect(screen.getByTestId("finops-debt-waste-value")).toHaveAttribute(
      "data-cost-state",
      "partial",
    );
    expect(screen.getByTestId("finops-debt-heading")).toHaveTextContent(
      "Known FinOps Debt Subtotal",
    );
    expect(screen.getByTestId("finops-debt-saved-value")).toHaveAttribute(
      "data-cost-state",
      "stated",
    );
    expect(screen.getByTestId("finops-debt-saved-value")).toHaveTextContent("$100");
    expect(screen.getByTestId("finops-debt-remaining-unavailable")).toBeVisible();
    expect(screen.queryByText(/in customer savings available/i)).not.toBeInTheDocument();
  });

  it("fails a marker-less legacy zero payload unavailable instead of inventing $0", async () => {
    const legacy = {
      ...completeMetrics,
      total_estimated_waste_usd: 0,
      open_findings: 0,
      total_saved_usd: 0,
      resolved_findings: 0,
    };
    delete legacy.open_cost_withheld_count;
    delete legacy.open_cost_unknown_count;
    delete legacy.resolved_cost_withheld_count;
    delete legacy.resolved_cost_unknown_count;

    await renderPage(legacy);

    expect(screen.getByTestId("finops-debt-waste-value")).toHaveAttribute(
      "data-cost-state",
      "unavailable",
    );
    expect(screen.getByTestId("finops-debt-saved-value")).toHaveAttribute(
      "data-cost-state",
      "unavailable",
    );
    expect(screen.getByTestId("finops-debt-hero")).not.toHaveTextContent("$0");
    expect(screen.getByTestId("finops-debt-remaining-unavailable")).toBeVisible();
  });

  it("renders top-org complete, mixed, withheld, unknown, and legacy rows in API order", async () => {
    await renderPage({
      ...completeMetrics,
      top_orgs: [
        {
          org_id: "scan-rank-1",
          tier: "enterprise",
          scan_count: 50,
          total_cost: 900,
          open_findings: 2,
          open_cost_withheld_count: 0,
          open_cost_unknown_count: 0,
        },
        {
          org_id: "scan-rank-2",
          tier: "credits",
          scan_count: 40,
          total_cost: 100,
          open_findings: 3,
          open_cost_withheld_count: 1,
          open_cost_unknown_count: 1,
        },
        {
          org_id: "scan-rank-3",
          tier: "credits",
          scan_count: 30,
          total_cost: 9000,
          open_findings: 2,
          open_cost_withheld_count: 2,
          open_cost_unknown_count: 0,
        },
        {
          org_id: "scan-rank-4",
          tier: "credits",
          scan_count: 20,
          total_cost: 8000,
          open_findings: 2,
          open_cost_withheld_count: 0,
          open_cost_unknown_count: 2,
        },
        {
          org_id: "scan-rank-5",
          tier: "credits",
          scan_count: 10,
          total_cost: 7000,
          open_findings: 2,
        },
      ],
    });

    const rows = screen.getAllByTestId("admin-top-org-row");
    expect(rows.map((row) => within(row).getByText(/scan-rank-/).textContent)).toEqual([
      "scan-rank-1",
      "scan-rank-2",
      "scan-rank-3",
      "scan-rank-4",
      "scan-rank-5",
    ]);
    expect(rows.map((row) => within(row).getByText(/scans$/).textContent)).toEqual([
      "50 scans",
      "40 scans",
      "30 scans",
      "20 scans",
      "10 scans",
    ]);

    const costs = screen.getAllByTestId("admin-top-org-cost");
    expect(costs[0]).toHaveTextContent("$900/mo waste detected");
    expect(costs[0].childNodes).toHaveLength(1);
    expect(costs[0].childNodes[0].nodeType).toBe(Node.TEXT_NODE);
    expect(costs[0].querySelector("[data-cost-state]")).toBeNull();
    expect(costs[1].querySelector("[data-cost-state]")).toHaveAttribute(
      "data-cost-state",
      "partial",
    );
    expect(costs[1]).toHaveTextContent(
      "$100/mo known · estimate withheld for 1 finding; estimate unavailable for 1 finding",
    );
    expect(costs[2]).toHaveTextContent("— estimate withheld");
    expect(rows[2]).not.toHaveTextContent("$9,000");
    expect(costs[3]).toHaveTextContent("— estimate unavailable");
    expect(rows[3]).not.toHaveTextContent("$8,000");
    expect(costs[4]).toHaveTextContent("— estimate unavailable");
    expect(rows[4]).not.toHaveTextContent("$7,000");
    expect(screen.getByText(/ranked by scan activity/i)).toBeVisible();
  });

  it("keeps the partial-admin warning while metrics fallback monetary values are unavailable", async () => {
    apiMocks.fetchAdminMetrics.mockRejectedValue(new Error("metrics unavailable"));
    render((await AdminPage()) as ReactElement);

    expect(screen.getByText("Partial admin data loaded")).toBeVisible();
    expect(screen.getByText(/Unavailable panel: metrics/)).toBeVisible();
    expect(screen.getByTestId("finops-debt-waste-value")).toHaveAttribute(
      "data-cost-state",
      "unavailable",
    );
    expect(screen.getByTestId("finops-debt-saved-value")).toHaveAttribute(
      "data-cost-state",
      "unavailable",
    );
    expect(screen.getByTestId("finops-debt-hero")).not.toHaveTextContent("$0");
    expect(screen.getByLabelText("Total Scans")).toHaveTextContent("0");
    expect(screen.getByText("Top organisations unavailable")).toBeVisible();
    expect(screen.queryByText("No active organisations yet")).not.toBeInTheDocument();
  });
});
