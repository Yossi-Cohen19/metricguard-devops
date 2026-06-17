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

  it("reuses the $47K illustrative figure and marks the example illustrative", () => {
    expect(VERDICT.costLabel).toContain("$47K");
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
});
