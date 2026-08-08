import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { FindingDetail } from "@/lib/api";
import {
  FindingEconomicBreakdown,
  FindingEvidencePanel,
  FindingProvenancePanel,
  FindingSourceSnippet,
} from "../finding-detail-enrichment";

function makeFinding(overrides: Partial<FindingDetail> = {}): FindingDetail {
  return {
    id: "f-001",
    report_id: "r-001",
    org_id: "org-1",
    rule_id: "MG-PY-001",
    severity: "critical",
    message: "Unbounded user_id label",
    repository: "smoke",
    file_path: "smoke/app/metrics.py",
    start_line: 42,
    end_line: 42,
    confidence: 0.94,
    is_true_positive: null,
    engine_name: "MetricGuard",
    engine_version: "1.9.1",
    engine_commit: "abcdef1234567890",
    dfa_trace: null,
    code_snippet: "REQUESTS.labels(user_id=user_id).inc()",
    code_before: [],
    code_after: [],
    remediation_hint: "Remove the user_id label.",
    estimated_monthly_cost: 2400,
    cost_withheld: false,
    metric_cardinality: 400000,
    status: "open",
    jira_issue_key: "",
    fingerprint: "fp-1",
    owner: "@platform",
    label_name: "user_id",
    metric_name: "phase2_requests",
    scan_tier: "enterprise",
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-07-03T00:00:00Z",
    resolved_at: null,
    classification: "TRUE_DANGER",
    matched_gate: "ssa_validated",
    taint_path: ["request", "labels", "Counter.inc"],
    evidence: {
      ssa: { sink: "prometheus_client.Counter.labels" },
      dfa_reasoning: ["user_id is not bounded"],
    },
    ...overrides,
  };
}

describe("finding detail enrichment panels", () => {
  it("renders SARIF region snippet with the persisted source line", () => {
    render(<FindingSourceSnippet finding={makeFinding()} />);
    expect(screen.getByTestId("finding-source-snippet")).toHaveTextContent(
      "smoke/app/metrics.py:42",
    );
    expect(screen.getByText("REQUESTS.labels(user_id=user_id).inc()")).toBeInTheDocument();
  });

  it("renders label, metric, classification, and engine provenance", () => {
    render(<FindingProvenancePanel finding={makeFinding()} />);
    const panel = screen.getByTestId("finding-provenance-panel");
    expect(panel).toHaveTextContent("Label:");
    expect(panel).toHaveTextContent("user_id");
    expect(panel).toHaveTextContent("Metric:");
    expect(panel).toHaveTextContent("phase2_requests");
    expect(panel).toHaveTextContent("True danger · SSA validated gate");
    expect(panel).toHaveTextContent("abcdef123456");
  });

  it("renders generic structured evidence, not only legacy ssa_trace arrays", () => {
    render(<FindingEvidencePanel finding={makeFinding()} />);
    const panel = screen.getByTestId("finding-evidence-panel");
    expect(panel).toHaveTextContent("request");
    expect(panel).toHaveTextContent("ssa.sink");
    expect(panel).toHaveTextContent("prometheus_client.Counter.labels");
    expect(panel).toHaveTextContent("dfa_reasoning.1");
    expect(panel).toHaveTextContent("user_id is not bounded");
  });

  it("renders economic breakdown and live cardinality sidecars when present", () => {
    render(
      <FindingEconomicBreakdown
        finding={makeFinding({
          observed_cardinality: 17,
          observed_provider: "datadog",
          observed_window: "7d",
          display_estimate_source: "observed",
          display_cardinality: 17,
          display_cardinality_source: "live telemetry via datadog over 7d",
        })}
      />,
    );
    const panel = screen.getByTestId("finding-economic-breakdown");
    expect(panel).toHaveTextContent("$2,400");
    expect(panel).toHaveTextContent("Observed");
    expect(panel).toHaveTextContent("Observed cardinality");
    expect(panel).toHaveTextContent("17 distinct user_id values");
    expect(panel).toHaveTextContent("17 via datadog over 7d");
  });

  it("renders customized estimate badges and disclosure copy", () => {
    render(
      <FindingEconomicBreakdown
        finding={makeFinding({
          estimated_monthly_cost: 1625,
          assumed_cardinality: 250000,
          impact_unit_price_usd: 0.0065,
          impact_cardinality_archetype: "user_id",
          display_estimate_source: "customized",
          display_cardinality: 250000,
          display_cardinality_source: "registered_users",
          display_cost_basis: "Derived from the organisation scale profile.",
        })}
      />,
    );
    const panel = screen.getByTestId("finding-economic-breakdown");
    expect(panel).toHaveTextContent("Customized");
    expect(panel).toHaveTextContent("Customized at 250,000 distinct user_id values");
    expect(panel).toHaveTextContent("Cardinality source:");
    expect(panel).toHaveTextContent("registered_users");
  });
});

describe("FindingEconomicBreakdown withheld series", () => {
  // Explicit nulls = the scanner withheld the series estimate (nullable API
  // fields since migration 049). The card must render a dash, never the
  // fabricated unknown_dynamic 5,000 default and never a confident 0.
  const withheld = () =>
    makeFinding({
      metric_cardinality: null,
      assumed_cardinality: null,
      impact_cardinality_archetype: "unknown_dynamic",
      estimated_monthly_cost: 0,
    });

  it("renders a dash for modeled cardinality instead of a fabricated 5,000", () => {
    render(<FindingEconomicBreakdown finding={withheld()} />);
    const card = screen.getByTestId("finding-economic-breakdown");
    expect(card).toHaveTextContent("—");
    expect(card).not.toHaveTextContent("5,000");
    expect(card).toHaveTextContent("withheld");
  });

  it("keeps rendering a stated cardinality unchanged", () => {
    render(<FindingEconomicBreakdown finding={makeFinding()} />);
    const card = screen.getByTestId("finding-economic-breakdown");
    expect(card).toHaveTextContent("400,000");
  });

  it("a stated zero renders 0, distinct from the withheld dash", () => {
    render(
      <FindingEconomicBreakdown
        finding={makeFinding({ metric_cardinality: 0, assumed_cardinality: 0 })}
      />,
    );
    const card = screen.getByTestId("finding-economic-breakdown");
    expect(card).toHaveTextContent("Modeled cardinality");
    const value = screen.getByText("Modeled cardinality").nextElementSibling;
    expect(value).toHaveTextContent("0");
  });
});
