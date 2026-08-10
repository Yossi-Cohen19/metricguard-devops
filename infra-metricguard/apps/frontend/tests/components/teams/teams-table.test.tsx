import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TeamsTable } from "@/components/dashboard/teams/teams-table.client";
import type { TeamSummary } from "@/lib/api";

function team(overrides: Partial<TeamSummary>): TeamSummary {
  return {
    name: "team-a",
    display_name: "Alpha",
    total_findings: 2,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 400,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "svc-a",
    ...overrides,
  };
}

describe("<TeamsTable />", () => {
  it("renders the exact complement supplied by TeamsShell with stated formatting and ranks", () => {
    const rows = [
      team({ name: "team-d", display_name: "Delta", estimated_cost: 50 }),
      team({ name: "team-e", display_name: "Echo", estimated_cost: 20 }),
    ];
    render(
      <TeamsTable
        teams={rows}
        rankByName={new Map([["team-d", 4], ["team-e", 5]])}
        rankingUsesKnownSubtotals={false}
        previousTeams={undefined}
        onRowClick={vi.fn()}
      />,
    );
    const delta = screen.getByRole("row", { name: /delta/i });
    expect(screen.getByRole("columnheader", { name: "Rank" })).toBeInTheDocument();
    expect(within(delta).getByText("#4")).toBeInTheDocument();
    expect(within(delta).getByText(/\$50/)).toBeInTheDocument();
    expect(within(delta).getByText("/mo")).toBeInTheDocument();
    expect(screen.getByText("Echo")).toBeInTheDocument();
  });

  it("keeps active stated zero, partial, withheld, unknown, missing-marker, and clean rows visible", () => {
    const rows = [
      team({ name: "active-zero", display_name: "Active Zero", estimated_cost: 0 }),
      team({ name: "partial", display_name: "Partial", total_findings: 3, estimated_cost: 250, cost_unknown_count: 1 }),
      team({ name: "withheld", display_name: "Withheld", estimated_cost: 900, cost_withheld_count: 2 }),
      team({ name: "unknown", display_name: "Unknown", estimated_cost: 0, cost_unknown_count: 2 }),
      team({ name: "legacy", display_name: "Legacy", estimated_cost: 700, cost_withheld_count: undefined, cost_unknown_count: undefined }),
      team({ name: "clean", display_name: "Clean Team", total_findings: 0, estimated_cost: 0, top_repository: "" }),
    ];
    render(
      <TeamsTable
        teams={rows}
        rankByName={new Map([["partial", 4]])}
        rankingUsesKnownSubtotals
        previousTeams={undefined}
        onRowClick={vi.fn()}
      />,
    );

    expect(within(screen.getByRole("row", { name: "Active Zero" })).getByText(/\$0/)).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: "Active Zero" })).queryByText("✓")).toBeNull();
    expect(within(screen.getByRole("row", { name: "Partial" })).getByText(/\$250\/mo known/i)).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Known-cost rank" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("row", { name: "Partial" })).getByLabelText("Known-cost rank #4"),
    ).toHaveTextContent("#4known");
    expect(within(screen.getByRole("row", { name: "Withheld" })).getByText(/estimate withheld/i)).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: "Unknown" })).getByText(/estimate unavailable/i)).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: "Legacy" })).queryByText(/\$700/)).toBeNull();
    expect(within(screen.getByRole("row", { name: "Legacy" })).queryByText("✓")).toBeNull();
    expect(within(screen.getByRole("row", { name: "Clean Team" })).getByText("✓")).toBeInTheDocument();
  });

  it("renders a cost delta only when matching current and prior rows are complete", () => {
    const current = team({ name: "delta", display_name: "Delta", estimated_cost: 400 });
    const completePrior = team({ name: "delta", display_name: "Delta", estimated_cost: 300 });
    const { rerender } = render(
      <TeamsTable
        teams={[current]}
        rankByName={new Map([["delta", 4]])}
        rankingUsesKnownSubtotals={false}
        previousTeams={[completePrior]}
        onRowClick={vi.fn()}
      />,
    );
    expect(screen.getByTestId("delta-chip")).toHaveTextContent("↑ $100 vs last period");

    rerender(
      <TeamsTable
        teams={[current]}
        rankByName={new Map([["delta", 4]])}
        rankingUsesKnownSubtotals={false}
        previousTeams={[{ ...completePrior, total_findings: 3, cost_unknown_count: 1 }]}
        onRowClick={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("delta-chip")).toBeNull();
    expect(screen.getByText(/cost coverage unavailable/i)).toBeInTheDocument();
  });

  it("uses no-prior semantics when the matching prior team is absent", () => {
    render(
      <TeamsTable
        teams={[team({ name: "new", display_name: "New Team" })]}
        rankByName={new Map([["new", 4]])}
        rankingUsesKnownSubtotals={false}
        previousTeams={[]}
        onRowClick={vi.fn()}
      />,
    );
    expect(screen.getByText("— no prior data")).toBeInTheDocument();
  });

  it("fires onRowClick with the clicked team", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(
      <TeamsTable
        teams={[team({ name: "delta", display_name: "Delta" })]}
        rankByName={new Map([["delta", 4]])}
        rankingUsesKnownSubtotals={false}
        previousTeams={undefined}
        onRowClick={onRowClick}
      />,
    );
    await user.click(screen.getByRole("row", { name: /delta/i }));
    expect(onRowClick).toHaveBeenCalledWith(expect.objectContaining({ name: "delta" }));
  });

  it("renders an empty-state line when the shared complement is empty", () => {
    render(
      <TeamsTable
        teams={[]}
        rankByName={new Map()}
        rankingUsesKnownSubtotals={false}
        previousTeams={undefined}
        onRowClick={vi.fn()}
      />,
    );
    expect(screen.getByText(/All ranked teams shown in the impact cards above/i)).toBeInTheDocument();
  });
});
