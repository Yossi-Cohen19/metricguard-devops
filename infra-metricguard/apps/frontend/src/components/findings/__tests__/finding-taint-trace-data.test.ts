import { describe, expect, it } from "vitest";
import type { FindingDetail } from "@/lib/api";
import { buildTaintTraceModel, hasTaintTraceEvidence, type TaintTraceModel } from "../finding-taint-trace-data";

// Minimal FindingDetail-shaped fixture builder. Only the fields the mapper
// reads need to be present; the rest are filled with inert defaults so the
// object satisfies the type at the call site.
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
    ssa_sink: "prometheus.CounterVec.WithLabelValues",
    taint_path: [
      "gin.Context.Query",
      "labelVals",
      "prometheus.CounterVec.WithLabelValues",
    ],
    evidence: {
      ssa_trace: ['source: gin.Context.Query("user_id")'],
      dfa_reasoning: ["No enum/switch/const guard detected in scope"],
    },
    ...overrides,
  };
}

function modelFor(overrides: Partial<FindingDetail> = {}): TaintTraceModel {
  const model = buildTaintTraceModel(makeFinding(overrides));
  expect(model).not.toBeNull();
  return model!;
}

describe("buildTaintTraceModel", () => {
  it("maps real finding stages into the shared three-step flow", () => {
    const model = modelFor();
    expect(model.stages.map((g) => g.title)).toEqual([
      "Detection",
      "Classification",
      "Metric sink",
    ]);
    expect(model.stages[1].body).toContain("True danger");
  });

  it("derives source line from the first taint_path hop and token from the last hop", () => {
    const model = modelFor({
      label_name: "",
      label_or_tag_name: "",
      taint_path: [
        "gin.Context.Query",
        "labelVals",
        "prometheus.CounterVec.With",
      ],
    });
    expect(model.sourceLine).toBe("gin.Context.Query");
    expect(model.token).toBe("prometheus.CounterVec.With");
  });

  it("falls back to file_path:start_line for the source line when no taint_path", () => {
    const model = modelFor({ taint_path: [] });
    expect(model.sourceLine).toBe("internal/metrics/prometheus.go:42");
    // token still resolves to a sensible default rather than undefined.
    expect(typeof model.token).toBe("string");
    expect(model.token.length).toBeGreaterThan(0);
  });

  it("uses the real SSA trace annotation when ssa_trace is present", () => {
    const model = modelFor({
      evidence: {
        ssa_trace: ['source: gin.Context.Query("user_id") — untrusted HTTP query param', "more"],
      },
    });
    const ssaGate = model.gates.find((g) => g.label === "SSA")!;
    expect(ssaGate.label).toBe("SSA");
    expect(ssaGate.annotation).toBe('source: gin.Context.Query("user_id") — untrusted HTTP query param');
  });

  it("uses taint path as SSA annotation when there is no ssa_trace", () => {
    const model = modelFor({ evidence: { dfa_reasoning: ["No boundedness proof"] } });
    const ssaGate = model.gates.find((g) => g.label === "SSA")!;
    expect(ssaGate.annotation).toBe(
      "gin.Context.Query → labelVals → prometheus.CounterVec.WithLabelValues",
    );
  });

  it("uses the classification for the Signal classifier gate annotation", () => {
    const model = modelFor({ classification: "NEEDS_REVIEW" });
    const sigGate = model.gates.find((g) => g.label === "Signal classifier")!;
    expect(sigGate.annotation).toBe("Needs review");
    expect(model.stages[1].body).toContain("Needs review");
  });

  it("maps classifier-prefixed verdicts into human-readable copy", () => {
    const model = modelFor({ classification: "heuristic:true_danger", matched_gate: undefined });
    expect(model.stages[1].body).toContain("True danger · heuristic gate");
    expect(model.verdict.level).toBe("True danger · heuristic gate");
  });

  it("uses actual Semgrep / DFA / sink annotations instead of canned captions", () => {
    const model = modelFor();
    expect(model.gates.find((g) => g.n === 1)!.annotation).toBe("MG-GO-001");
    expect(model.gates.find((g) => g.n === 2)!.annotation).toBe(
      "No enum/switch/const guard detected in scope",
    );
    expect(model.gates.find((g) => g.n === 5)!.annotation).toBe(
      "prometheus.CounterVec.WithLabelValues",
    );
  });

  it("builds the verdict from classification and cost", () => {
    const model = modelFor({
      classification: "TRUE_DANGER",
      estimated_monthly_cost: 8400,
    });
    expect(model.verdict.level).toBe("True danger");
    expect(model.verdict.costLabel).toBe("~$8,400/mo");
  });

  it("defaults verdict level to True danger and cost to 0 when missing", () => {
    const model = modelFor({
      classification: undefined,
      estimated_monthly_cost: 0,
    });
    expect(model.verdict.level).toBe("True danger");
    expect(model.verdict.costLabel).toBe("~$0/mo");
  });

  it("renders an LCFL stage only when live-cardinality fields are present", () => {
    const model = modelFor({
      lcfl_status: "OBSERVED_UNBOUNDED",
      observed_cardinality: 1001,
      observed_provider: "prometheus",
      observed_window: "7d",
    });
    expect(model.gates.find((g) => g.label === "LCFL")?.annotation).toBe(
      "OBSERVED_UNBOUNDED · 1,001 series · prometheus · 7d",
    );
  });

  it("returns null when the finding has no real trace/proof evidence", () => {
    const finding = makeFinding({
      dfa_trace: null,
      evidence: undefined,
      taint_path: undefined,
      classification: undefined,
      ssa_sink: undefined,
      matched_gate: undefined,
      cardinality_class: undefined,
      engine_confidence: undefined,
      lcfl_status: undefined,
      observed_cardinality: undefined,
      observed_provider: undefined,
    });
    expect(buildTaintTraceModel(finding)).toBeNull();
    expect(hasTaintTraceEvidence(finding)).toBe(false);
  });
});
