import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { RecentScansTimeline } from "@/components/findings/recent-scans-timeline";
import type { RecentReportSummary } from "@/lib/api";

function report(overrides: Partial<RecentReportSummary> = {}): RecentReportSummary {
  return {
    id: "report-1",
    repository: "acme/widgets",
    commit_sha: "abcdef1234567890",
    branch: "main",
    received_at: "2026-07-14T09:30:00Z",
    finding_count: 0,
    parse_state: "clean",
    ...overrides,
  };
}

describe("<RecentScansTimeline />", () => {
  it("renders a real no-upload state instead of placeholder scan rows", () => {
    render(<RecentScansTimeline scans={[]} />);
    expect(screen.getByTestId("no-upload-state")).toHaveTextContent(
      "No scans have been uploaded yet.",
    );
    expect(screen.getByText("--upload")).toBeInTheDocument();
    expect(screen.queryByTestId("scan-skeleton-row")).not.toBeInTheDocument();
  });

  it("shows a successful clean receipt distinctly from no upload", () => {
    render(<RecentScansTimeline scans={[report()]} />);
    const receipt = screen.getByTestId("recent-report-clean");
    expect(receipt).toHaveTextContent("Upload complete");
    expect(receipt).toHaveTextContent(
      "The report was processed successfully and has no findings to review.",
    );
    expect(receipt).toHaveTextContent(
      "acme/widgets, branch main, commit abcdef123456",
    );
  });

  it("shows the database-provided stored finding count", () => {
    render(
      <RecentScansTimeline
        scans={[report({ parse_state: "findings", finding_count: 12 })]}
      />,
    );
    expect(screen.getByTestId("recent-report-findings")).toHaveTextContent(
      "12 findings ready to review",
    );
    expect(screen.getByTestId("recent-report-findings")).toHaveTextContent(
      "MetricGuard processed the report and added its findings to the dashboard.",
    );
  });

  it("shows sanitized needs-attention guidance and the support mailbox", () => {
    render(
      <RecentScansTimeline
        scans={[
          report({
            parse_state: "needs_attention",
            repository: undefined,
            commit_sha: undefined,
            branch: undefined,
          }),
        ]}
      />,
    );
    const receipt = screen.getByTestId("recent-report-needs_attention");
    expect(receipt).toHaveTextContent("Upload needs attention");
    expect(receipt).toHaveTextContent(
      "could not finish preparing all findings for the dashboard",
    );
    expect(receipt).toHaveTextContent("Repository metadata hidden");
    const support = screen.getByRole("link", { name: "support@metricguard.io" });
    expect(support).toHaveAttribute("href", "mailto:support@metricguard.io");
    expect(receipt).not.toHaveTextContent("parser");
    expect(receipt).not.toHaveTextContent("processing");
  });

  it("shows a bounded unavailable state without claiming there are no uploads", () => {
    render(<RecentScansTimeline unavailable />);
    const unavailable = screen.getByTestId("recent-uploads-unavailable");
    expect(unavailable).toHaveTextContent("Recent uploads are temporarily unavailable.");
    expect(unavailable).not.toHaveTextContent("No scans have been uploaded yet.");
    expect(screen.getByRole("link", { name: "support@metricguard.io" })).toHaveAttribute(
      "href",
      "mailto:support@metricguard.io",
    );
  });
});
