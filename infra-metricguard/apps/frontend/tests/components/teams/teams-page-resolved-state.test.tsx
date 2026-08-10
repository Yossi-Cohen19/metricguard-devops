import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TeamSummary } from "@/lib/api";

vi.mock("@/lib/auth-helper", () => ({
  safeAuth: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/api-server", () => ({
  getOrgLicenseKey: vi.fn().mockResolvedValue("mg_test_123"),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    fetchByOwner: vi.fn(),
    fetchByOwnerAt: vi.fn(),
    fetchByOwnerResolved: vi.fn(),
    fetchOwnerTrend: vi.fn(),
  };
});
vi.mock("@/components/dashboard/teams/period-selector.client", () => ({
  PeriodSelector: () => <span>Period selector</span>,
}));
vi.mock("@/components/dashboard/teams/page-header-kebab.client", () => ({
  PageHeaderKebab: () => <span>Page actions</span>,
}));
vi.mock("@/components/dashboard/teams/teams-kpi-strip", () => ({
  TeamsKpiStrip: () => <div>Team KPIs</div>,
}));
vi.mock("@/components/dashboard/teams/teams-shell.client", () => ({
  TeamsShell: () => <div>Teams leaderboard</div>,
}));

import TeamsPage from "@/app/(dashboard)/teams/page";
import {
  fetchByOwner,
  fetchByOwnerAt,
  fetchByOwnerResolved,
  fetchOwnerTrend,
} from "@/lib/api";

const currentTeam: TeamSummary = {
  name: "team-a",
  display_name: "Team A",
  total_findings: 1,
  critical_count: 0,
  high_count: 1,
  estimated_cost: 400,
  cost_withheld_count: 0,
  cost_unknown_count: 0,
  top_repository: "service-a",
};

async function renderPage() {
  const ui = await TeamsPage({ searchParams: Promise.resolve({ period: "30d" }) });
  render(ui);
}

describe("TeamsPage resolved-findings state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchByOwner).mockResolvedValue([currentTeam]);
    vi.mocked(fetchByOwnerAt).mockResolvedValue([currentTeam]);
    vi.mocked(fetchOwnerTrend).mockResolvedValue({ series: [] });
  });

  it("renders unavailable rather than an empty teaching state when resolved fetch rejects", async () => {
    vi.mocked(fetchByOwnerResolved).mockRejectedValue(new Error("resolved endpoint failed"));

    await renderPage();

    expect(screen.getByText("CODEOWNERS Leaderboard")).toBeInTheDocument();
    expect(screen.getByText("Resolved findings unavailable.")).toBeInTheDocument();
    expect(screen.queryByText(/No resolved findings yet/i)).toBeNull();
  });

  it("keeps the teaching empty state for a successful empty resolved response", async () => {
    vi.mocked(fetchByOwnerResolved).mockResolvedValue([]);

    await renderPage();

    expect(screen.getByText(/No resolved findings yet/i)).toBeInTheDocument();
    expect(screen.queryByText("Resolved findings unavailable.")).toBeNull();
  });
});
