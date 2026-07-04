import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FindingRemediationCard } from "../finding-remediation-card";

vi.mock("@/components/dashboard/code-diff-dynamic.client", () => ({
  CodeDiff: ({
    codeBefore,
    codeAfter,
  }: {
    codeBefore: string;
    codeAfter: string;
    filePath: string;
    startLine: number;
  }) => (
    <div data-testid="mock-code-diff">
      <span>{codeBefore}</span>
      <span>{codeAfter}</span>
    </div>
  ),
}));

describe("<FindingRemediationCard />", () => {
  it("keeps the premium before-to-after diff when machine-safe replacement code exists", () => {
    render(
      <FindingRemediationCard
        remediationHint="Remove the raw user_id label."
        codeBefore={["metric.labels(user_id=user_id).inc()"]}
        codeAfter={["metric.labels(user_bucket=user_bucket).inc()"]}
        filePath="internal/metrics.py"
        startLine={42}
      />,
    );

    expect(screen.getByTestId("mock-code-diff")).toHaveTextContent(
      "metric.labels(user_id=user_id).inc()",
    );
    expect(screen.getByTestId("mock-code-diff")).toHaveTextContent(
      "metric.labels(user_bucket=user_bucket).inc()",
    );
    expect(screen.getByText("Verified patch")).toBeInTheDocument();
    expect(screen.queryByText(/Current code \/ context/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
  });

  it("renders a single-column advisory layout when only current code is present", () => {
    render(
      <FindingRemediationCard
        remediationHint="Replace the raw path label with a bounded route template."
        codeBefore={["REQUESTS.labels(path=request.path).inc()"]}
        codeAfter={[]}
        filePath="controllers/metrics.py"
        startLine={118}
      />,
    );

    expect(screen.getByText("Guidance")).toBeInTheDocument();
    expect(screen.getByText("Recommended fix")).toBeInTheDocument();
    expect(screen.getByText("Current code / context")).toBeInTheDocument();
    expect(screen.getByTestId("remediation-current-code")).toHaveTextContent(
      "REQUESTS.labels(path=request.path).inc()",
    );
    expect(screen.queryByTestId("mock-code-diff")).not.toBeInTheDocument();
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
  });

  it("renders prose-only guidance when neither code snippet is present", () => {
    render(
      <FindingRemediationCard
        remediationHint="Review the metric label set and keep only bounded values."
        codeBefore={[]}
        codeAfter={[]}
        filePath="controllers/metrics.py"
        startLine={118}
      />,
    );

    expect(screen.getByTestId("finding-remediation-card")).toHaveTextContent(
      "Review the metric label set and keep only bounded values.",
    );
    expect(screen.getByText("Guidance")).toBeInTheDocument();
    expect(screen.queryByText("Recommended fix")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mock-code-diff")).not.toBeInTheDocument();
    expect(screen.queryByText(/Current code \/ context/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
  });
});
