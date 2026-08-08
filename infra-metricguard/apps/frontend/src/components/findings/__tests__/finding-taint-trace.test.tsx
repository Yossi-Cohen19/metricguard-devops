import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FindingDetail } from "@/lib/api";

function makeFinding(overrides: Partial<FindingDetail> = {}): FindingDetail {
  return {
    id: "f-001",
    report_id: "r-001",
    org_id: "org-1",
    rule_id: "MG-GO-001",
    severity: "critical",
    message: "msg",
    repository: "repo",
    file_path: "internal/metrics/prometheus.go",
    start_line: 42,
    end_line: 48,
    confidence: 0.9,
    is_true_positive: null,
    engine_name: "metricguard-dfa",
    engine_version: "1.0.0",
    dfa_trace: null,
    code_before: [],
    code_after: [],
    remediation_hint: "",
    estimated_monthly_cost: 8400,
    cost_withheld: false,
    metric_cardinality: 1_000_000,
    status: "open",
    jira_issue_key: "",
    fingerprint: "abc",
    owner: "@team",
    label_name: "user_id",
    metric_name: "http_requests_total",
    scan_tier: "enterprise",
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-03-15T14:23:00Z",
    resolved_at: null,
    classification: "TRUE_DANGER",
    taint_path: [
      "gin.Context.Query",
      "labelVals",
      "prometheus.CounterVec.With",
    ],
    evidence: {
      ssa_trace: [
        'source: gin.Context.Query("user_id")',
        "propagated via: labelVals",
        "sink: prometheus.CounterVec.With(labelVals)",
      ],
      dfa_reasoning: [
        "No boundedness proof found for user_id",
      ],
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetModules();
  // Stub IO so it never auto-fires → default mode stays at step 0 (offscreen).
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// Helper: import the component with useReducedMotion mocked to a fixed value.
// motion/react's useReducedMotion reads matchMedia in an effect, so mocking it
// directly (as the rest of this codebase does — see animated-numeral.test.tsx)
// gives a deterministic, synchronous reduced-motion signal.
async function importWithReducedMotion(reduced: boolean) {
  vi.doMock("motion/react", async () => {
    const actual =
      await vi.importActual<typeof import("motion/react")>("motion/react");
    return { ...actual, useReducedMotion: () => reduced };
  });
  return (await import("../finding-taint-trace.client")).FindingTaintTrace;
}

describe("FindingTaintTrace", () => {
  it("renders without crashing given a fixture FindingDetail", async () => {
    const FindingTaintTrace = await importWithReducedMotion(false);
    render(<FindingTaintTrace finding={makeFinding()} />);
    expect(screen.getByTestId("finding-taint-trace")).toBeInTheDocument();
  });

  it("renders all 3 shared trace stages lit + verdict with the real cost under prefers-reduced-motion", async () => {
    const FindingTaintTrace = await importWithReducedMotion(true);
    render(<FindingTaintTrace finding={makeFinding()} />);
    for (let n = 1; n <= 3; n++) {
      expect(screen.getByTestId(`ftt-gate-${n}`)).toHaveAttribute(
        "data-lit",
        "true",
      );
    }
    const verdict = screen.getByTestId("ftt-verdict");
    expect(verdict).toHaveTextContent("True danger");
    expect(verdict).toHaveTextContent("$8,400");
  });

  it("does not light gates or show verdict before the animation runs (offscreen)", async () => {
    const FindingTaintTrace = await importWithReducedMotion(false);
    render(<FindingTaintTrace finding={makeFinding()} />);
    expect(screen.getByTestId("ftt-gate-1")).toHaveAttribute(
      "data-lit",
      "false",
    );
    expect(screen.getByTestId("ftt-label-1")).toHaveTextContent("Detection");
    expect(screen.getByTestId("ftt-label-2")).toHaveTextContent("Classification");
    expect(screen.getByTestId("ftt-label-3")).toHaveTextContent("Metric sink");
    expect(screen.queryByTestId("ftt-verdict")).not.toBeInTheDocument();
  });

  it("draws the sink but never marks it exploded", async () => {
    const FindingTaintTrace = await importWithReducedMotion(true);
    render(<FindingTaintTrace finding={makeFinding()} />);
    expect(screen.getByTestId("ftt-sink")).toHaveAttribute(
      "data-exploded",
      "false",
    );
  });

  it("states that the value reaches the sink and was caught before production", async () => {
    const FindingTaintTrace = await importWithReducedMotion(true);
    render(<FindingTaintTrace finding={makeFinding()} />);
    expect(screen.getByTestId("ftt-verdict")).toHaveTextContent(
      "Evidence shows this value reaches the metric sink",
    );
    expect(screen.queryByText(/never reaches the metric sink/i)).not.toBeInTheDocument();
  });

  it("renders nothing, including Replay, when no real finding evidence is available", async () => {
    const FindingTaintTrace = await importWithReducedMotion(true);
    render(
      <FindingTaintTrace
        finding={makeFinding({
          dfa_trace: null,
          evidence: undefined,
          taint_path: undefined,
          classification: undefined,
          ssa_sink: undefined,
          matched_gate: undefined,
          cardinality_class: undefined,
          engine_confidence: undefined,
        })}
      />,
    );
    expect(screen.queryByTestId("finding-taint-trace")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ftt-replay")).not.toBeInTheDocument();
  });

  it("does not render an illustrative tag (this is a real reading)", async () => {
    const FindingTaintTrace = await importWithReducedMotion(true);
    render(<FindingTaintTrace finding={makeFinding()} />);
    expect(screen.queryByText(/illustrative/i)).not.toBeInTheDocument();
  });
});
