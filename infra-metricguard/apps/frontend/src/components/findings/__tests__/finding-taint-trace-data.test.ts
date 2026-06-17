import { describe, expect, it } from "vitest";
import type { FindingDetail } from "@/lib/api";
import { buildTaintTraceModel } from "../finding-taint-trace-data";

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
    ...overrides,
  };
}

describe("buildTaintTraceModel", () => {
  it("maps the five gate labels in the fixed order", () => {
    const model = buildTaintTraceModel(makeFinding());
    expect(model.gates.map((g) => g.label)).toEqual([
      "Semgrep",
      "DFA",
      "SSA",
      "Signal classifier",
      "LCFL",
    ]);
    expect(model.gates.map((g) => g.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it("derives source line from the first taint_path hop and token from the last hop", () => {
    const model = buildTaintTraceModel(
      makeFinding({
        taint_path: [
          "gin.Context.Query",
          "labelVals",
          "prometheus.CounterVec.With",
        ],
      }),
    );
    expect(model.sourceLine).toBe("gin.Context.Query");
    expect(model.token).toBe("prometheus.CounterVec.With");
  });

  it("falls back to file_path:start_line for the source line when no taint_path", () => {
    const model = buildTaintTraceModel(makeFinding({ taint_path: [] }));
    expect(model.sourceLine).toBe("internal/metrics/prometheus.go:42");
    // token still resolves to a sensible default rather than undefined.
    expect(typeof model.token).toBe("string");
    expect(model.token.length).toBeGreaterThan(0);
  });

  it("uses a CONCISE SSA gate annotation when ssa_trace is present (long traces overflow the rail; full text lives in the evidence accordion)", () => {
    const model = buildTaintTraceModel(
      makeFinding({
        evidence: {
          // A realistically-long ssa_trace line must NOT be used verbatim here.
          ssa_trace: ['source: gin.Context.Query("user_id") — untrusted HTTP query param', "more"],
        },
      }),
    );
    const ssaGate = model.gates.find((g) => g.n === 3)!;
    expect(ssaGate.label).toBe("SSA");
    expect(ssaGate.annotation).toBe("tainted across calls");
  });

  it("uses a 'reaches the sink' SSA annotation when there is no ssa_trace", () => {
    const model = buildTaintTraceModel(makeFinding());
    const ssaGate = model.gates.find((g) => g.n === 3)!;
    expect(ssaGate.annotation).toBe("reaches the sink");
  });

  it("uses the classification for the Signal classifier gate annotation", () => {
    const model = buildTaintTraceModel(
      makeFinding({ classification: "NEEDS_REVIEW" }),
    );
    const sigGate = model.gates.find((g) => g.n === 4)!;
    expect(sigGate.annotation).toBe("NEEDS_REVIEW");
  });

  it("defaults the Signal classifier annotation to TRUE_DANGER", () => {
    const model = buildTaintTraceModel(makeFinding());
    const sigGate = model.gates.find((g) => g.n === 4)!;
    expect(sigGate.annotation).toBe("TRUE_DANGER");
  });

  it("uses concise defaults for Semgrep / DFA / LCFL gates", () => {
    const model = buildTaintTraceModel(makeFinding());
    expect(model.gates.find((g) => g.n === 1)!.annotation).toBe(
      "candidate label found",
    );
    expect(model.gates.find((g) => g.n === 2)!.annotation).toBe(
      "no boundedness proof",
    );
    expect(model.gates.find((g) => g.n === 5)!.annotation).toBe(
      "projected blast radius",
    );
  });

  it("builds the verdict from classification and cost", () => {
    const model = buildTaintTraceModel(
      makeFinding({
        classification: "TRUE_DANGER",
        estimated_monthly_cost: 8400,
      }),
    );
    expect(model.verdict.level).toBe("TRUE_DANGER");
    expect(model.verdict.costLabel).toBe("~$8,400/mo");
  });

  it("defaults verdict level to TRUE_DANGER and cost to 0 when missing", () => {
    const model = buildTaintTraceModel(
      makeFinding({
        classification: undefined,
        estimated_monthly_cost: 0,
      }),
    );
    expect(model.verdict.level).toBe("TRUE_DANGER");
    expect(model.verdict.costLabel).toBe("~$0/mo");
  });
});
