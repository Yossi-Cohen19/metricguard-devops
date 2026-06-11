import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { KpiStrip } from "@/components/strips/kpi-strip";

describe("KpiStrip (Spec §6.2)", () => {
  it("renders 5 cards: Uploaded Scans, Open Risk Items, Resolved Fixes, Owner Teams, Suppressed Debt", () => {
    render(
      <KpiStrip totalScans={1284} openFindings={47} resolved={219} teams={6} suppressed={3}
        deltas={{ scans: "+42 this week", open: "-8 today", resolved: "+12 this week",
                  teams: "+1 this month", suppressed: "0 today" }} />,
    );
    expect(screen.getByText("1,284")).toBeInTheDocument();
    expect(screen.getByText("47")).toBeInTheDocument();
    expect(screen.getByText("219")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("+42 this week")).toBeInTheDocument();
  });

  it("applies tabular-nums to every numeric cell", () => {
    const { container } = render(
      <KpiStrip totalScans={1} openFindings={2} resolved={3} teams={4} suppressed={5}
        deltas={{ scans: "", open: "", resolved: "", teams: "", suppressed: "" }} />,
    );
    container.querySelectorAll("[data-mg-kpi-value]").forEach((el) => {
      expect(el.className).toMatch(/tabular-nums/);
    });
  });
});
