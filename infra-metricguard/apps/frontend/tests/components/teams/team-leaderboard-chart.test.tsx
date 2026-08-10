import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TeamLeaderboardChart } from "@/components/dashboard/team-leaderboard-chart";
import type { TeamSummary } from "@/lib/api";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  BarChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CartesianGrid: () => null,
  XAxis: ({
    label,
    tickFormatter,
  }: {
    label: { value: string };
    tickFormatter: (value: number) => string;
  }) => (
    <output data-testid="cost-axis" data-label={label.value}>
      {tickFormatter(1000)}
    </output>
  ),
  YAxis: () => null,
  Tooltip: ({
    formatter,
  }: {
    formatter: (
      value: number,
      name: string,
      item: { payload: { monetary_state: string } },
    ) => [string, string];
  }) => {
    const [value, label] = formatter(500, "known_cost", {
      payload: { monetary_state: "stated" },
    });
    return <output data-testid="cost-tooltip">{value}|{label}</output>;
  },
  Bar: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Cell: () => null,
}));

function team(overrides: Partial<TeamSummary>): TeamSummary {
  return {
    name: "team-a",
    display_name: "Alpha",
    total_findings: 2,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 0,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "svc-a",
    ...overrides,
  };
}

describe("<TeamLeaderboardChart /> fail-closed monetary states", () => {
  it("keeps all-unavailable rows visible without a stale bar or clean claim", () => {
    render(
      <TeamLeaderboardChart
        teams={[
          team({
            name: "withheld",
            display_name: "Withheld Team",
            estimated_cost: 9000,
            cost_withheld_count: 2,
          }),
        ]}
      />,
    );
    expect(screen.getByText(/Monetary ranking unavailable/i)).toBeInTheDocument();
    expect(screen.getByText("Withheld Team")).toBeInTheDocument();
    expect(screen.getByText(/estimate withheld/i)).toBeInTheDocument();
    expect(screen.queryByText(/\$9,000/)).toBeNull();
    expect(screen.queryByText(/All teams are clean/i)).toBeNull();
  });

  it("does not call an active stated-zero team clean", () => {
    render(<TeamLeaderboardChart teams={[team({ display_name: "Active Zero" })]} />);
    expect(screen.getByText(/Monetary ranking unavailable/i)).toBeInTheDocument();
    expect(screen.getByText("Active Zero")).toBeInTheDocument();
    expect(screen.getByText("$0/mo")).toBeInTheDocument();
    expect(screen.queryByText(/All teams are clean/i)).toBeNull();
  });

  it("visibly discloses that a partial bar ranks a known subtotal", () => {
    render(
      <TeamLeaderboardChart
        teams={[
          team({
            display_name: "Partial Team",
            total_findings: 3,
            estimated_cost: 500,
            cost_unknown_count: 1,
          }),
        ]}
      />,
    );
    expect(screen.getByText(/Bars rank known monthly-cost subtotals/i)).toBeInTheDocument();
  });

  it("qualifies complete bars, the axis, and tooltip when an alternate row is unavailable", () => {
    render(
      <TeamLeaderboardChart
        teams={[
          team({ name: "complete", display_name: "Complete", estimated_cost: 500 }),
          team({
            name: "withheld",
            display_name: "Withheld",
            estimated_cost: 9000,
            cost_withheld_count: 2,
          }),
        ]}
      />,
    );

    expect(screen.getByText(/Bars rank known monthly-cost subtotals/i)).toBeInTheDocument();
    expect(screen.getByTestId("cost-axis")).toHaveAttribute(
      "data-label",
      "Known monthly-cost subtotal",
    );
    expect(screen.getByTestId("cost-axis")).toHaveTextContent("$1.0k known");
    expect(screen.getByTestId("cost-tooltip")).toHaveTextContent(
      "$500/mo known|Known Monthly Waste Subtotal",
    );
    expect(screen.getByText("Withheld").closest("li")).toHaveTextContent(/estimate withheld/i);
  });

  it("uses the clean posture only for a zero-population complete team", () => {
    render(
      <TeamLeaderboardChart
        teams={[team({ total_findings: 0, display_name: "Clean Team", top_repository: "" })]}
      />,
    );
    expect(screen.getByText(/All teams are clean — no open findings detected/i)).toBeInTheDocument();
  });

  it("does not claim that an eleventh ranked team lacks a monetary rank", () => {
    const teams = Array.from({ length: 11 }, (_, index) =>
      team({
        name: `team-${index + 1}`,
        display_name: `Team ${index + 1}`,
        estimated_cost: 1100 - index * 100,
      }),
    );
    render(<TeamLeaderboardChart teams={teams} />);
    expect(screen.getByText("Teams not displayed as bars")).toBeInTheDocument();
    expect(screen.getByText("Team 11")).toBeInTheDocument();
    expect(screen.queryByText(/Teams without a monetary rank/i)).toBeNull();
  });
});
