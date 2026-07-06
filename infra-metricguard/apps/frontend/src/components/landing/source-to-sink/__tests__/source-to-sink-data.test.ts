import { describe, it, expect } from "vitest";
import {
  PIPELINE_LAYERS,
  VERDICT,
  SECTION_COPY,
  TOKEN_LABEL,
  SOURCE_LINE_PREFIX,
  SOURCE_LINE_SUFFIX,
} from "../source-to-sink-data";

describe("source-to-sink-data", () => {
  it("has exactly 5 layers numbered 1..5 in order", () => {
    expect(PIPELINE_LAYERS.map((l) => l.n)).toEqual([1, 2, 3, 4, 5]);
  });

  it("names the layers Semgrep → DFA → SSA → Signal classifier → LCFL", () => {
    expect(PIPELINE_LAYERS.map((l) => l.label)).toEqual([
      "Semgrep",
      "DFA",
      "SSA",
      "Signal classifier",
      "LCFL",
    ]);
  });

  it("flags TRUE_DANGER at the signal classifier (layer 4) and in the verdict", () => {
    expect(PIPELINE_LAYERS[3].annotation).toBe("TRUE_DANGER");
    expect(VERDICT.level).toBe("TRUE_DANGER");
  });

  it("frames LCFL as a PROJECTED blast radius, never a live reading", () => {
    const lcfl = PIPELINE_LAYERS[4].annotation.toLowerCase();
    expect(lcfl).toContain("projected");
    expect(lcfl).toContain("blast radius");
  });

  it("uses no live-telemetry claim in any layer annotation", () => {
    for (const l of PIPELINE_LAYERS) {
      expect(l.annotation.toLowerCase()).not.toContain("live");
    }
  });

  it("uses a calculator-derived illustrative figure and marks the example illustrative", () => {
    expect(VERDICT.costLabel).toContain("$5,000");
    expect(VERDICT.resolveLine).toContain("100,000 user_id values");
    expect(VERDICT.resolveLine).toContain("$0.05/series/mo");
    expect(VERDICT.illustrativeTag.toLowerCase()).toContain("illustrative");
    expect(VERDICT.illustrativeTag.toLowerCase()).toContain("not a live");
  });

  it("uses the approved heading", () => {
    expect(SECTION_COPY.heading).toBe("Five layers. One verdict.");
  });

  it("composes the source line with the token", () => {
    expect(`${SOURCE_LINE_PREFIX}${TOKEN_LABEL}${SOURCE_LINE_SUFFIX}`).toBe(
      "counter.WithLabelValues(userID)",
    );
  });

  it("gives every layer a non-empty click-to-explain body", () => {
    for (const l of PIPELINE_LAYERS) {
      expect(l.explainer.length).toBeGreaterThan(40);
    }
  });

  it("names the SSA analyzers in the SSA explainer", () => {
    const ssa = PIPELINE_LAYERS[2].explainer;
    expect(ssa).toContain("Go SSA-IR");
    expect(ssa).toContain("JDT");
    expect(ssa).toContain("Roslyn");
    expect(ssa).toContain("TypeScript");
  });

  it("keeps the LCFL explainer honest about the no-connection default", () => {
    const lcfl = PIPELINE_LAYERS[4].explainer.toLowerCase();
    expect(lcfl).toContain("estimate");
    expect(lcfl).toContain("not live telemetry");
  });

  it("frames the demo as a single label's journey, distinct from the corpus", () => {
    expect(SECTION_COPY.demoTag.toLowerCase()).toContain("one label");
    expect(SECTION_COPY.subcopy.toLowerCase()).toContain("one unbounded label");
    expect(SECTION_COPY.subcopy.toLowerCase()).toContain("metric sink");
  });

  it("exposes the classifier's three colour-coded outcomes on the verdict layer", () => {
    const v = PIPELINE_LAYERS[3].verdicts;
    expect(v?.map((x) => x.label)).toEqual(["TRUE_DANGER", "NEEDS_REVIEW", "NOISE"]);
    expect(v?.map((x) => x.tone)).toEqual(["danger", "review", "noise"]);
    // other layers stay single-annotation
    expect(PIPELINE_LAYERS[0].verdicts).toBeUndefined();
  });
});
