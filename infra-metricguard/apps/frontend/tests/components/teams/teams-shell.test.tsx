import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TeamsShell } from "@/components/dashboard/teams/teams-shell.client";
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

describe("<TeamsShell /> leaderboard partition", () => {
  it("renders every team exactly once when fewer than three have positive known cost", () => {
    const teams = [
      team({ name: "alpha", display_name: "Alpha", estimated_cost: 500 }),
      team({ name: "bravo", display_name: "Bravo", total_findings: 3, estimated_cost: 300, cost_unknown_count: 1 }),
      team({ name: "charlie", display_name: "Charlie", estimated_cost: 0 }),
      team({ name: "delta", display_name: "Delta", estimated_cost: 900, cost_withheld_count: 2 }),
      team({ name: "echo", display_name: "Echo", total_findings: 0, estimated_cost: 0, top_repository: "" }),
    ];
    render(
      <TeamsShell
        teams={teams}
        previousTeams={undefined}
        licenseKey="test-license"
      />,
    );
    expect(screen.getAllByTestId(/^podium-rank-\d+$/)).toHaveLength(2);
    for (const row of teams) {
      expect(screen.getAllByText(row.display_name)).toHaveLength(1);
    }
  });

  it("keeps every all-unavailable team discoverable in the table", () => {
    const teams = [
      team({ name: "withheld", display_name: "Withheld", estimated_cost: 800, cost_withheld_count: 2 }),
      team({ name: "unknown", display_name: "Unknown", estimated_cost: 0, cost_unknown_count: 2 }),
      team({ name: "legacy", display_name: "Legacy", estimated_cost: 600, cost_withheld_count: undefined, cost_unknown_count: undefined }),
    ];
    render(
      <TeamsShell
        teams={teams}
        previousTeams={undefined}
        licenseKey="test-license"
      />,
    );
    expect(screen.queryByTestId("podium-hero")).toBeNull();
    for (const row of teams) {
      expect(screen.getAllByText(row.display_name)).toHaveLength(1);
    }
    expect(screen.queryByText(/\$800|\$600/)).toBeNull();
  });

  it("labels table ranks as known-cost when the partial ranked team is on the podium", () => {
    const teams = [
      team({
        name: "partial-first",
        display_name: "Partial First",
        total_findings: 3,
        estimated_cost: 900,
        cost_unknown_count: 1,
      }),
      team({ name: "second", display_name: "Second", estimated_cost: 700 }),
      team({ name: "third", display_name: "Third", estimated_cost: 500 }),
      team({ name: "fourth", display_name: "Fourth", estimated_cost: 300 }),
    ];

    render(
      <TeamsShell
        teams={teams}
        previousTeams={undefined}
        licenseKey="test-license"
      />,
    );

    expect(screen.getByTestId("podium-hero")).toHaveAccessibleName(
      /known monthly waste subtotal/i,
    );
    expect(screen.getByRole("columnheader", { name: "Known-cost rank" })).toBeInTheDocument();
    expect(screen.getByLabelText("Known-cost rank #4")).toHaveTextContent("#4known");
  });

  it("qualifies podium and table ranks when an unrankable team has unavailable cost", () => {
    const teams = [
      team({ name: "first", display_name: "First", estimated_cost: 900 }),
      team({ name: "second", display_name: "Second", estimated_cost: 700 }),
      team({ name: "third", display_name: "Third", estimated_cost: 500 }),
      team({
        name: "unavailable",
        display_name: "Unavailable",
        estimated_cost: 1200,
        cost_withheld_count: 2,
      }),
    ];

    render(
      <TeamsShell
        teams={teams}
        previousTeams={undefined}
        licenseKey="test-license"
      />,
    );

    expect(screen.getByTestId("podium-hero")).toHaveAccessibleName(
      /known monthly waste subtotal/i,
    );
    expect(screen.getAllByText(/known subtotal/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("columnheader", { name: "Known-cost rank" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Unavailable" })).not.toHaveTextContent("#");
  });
});
