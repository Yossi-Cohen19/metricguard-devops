// Single source of truth for the "Source → 5-layer → Sink" landing section.
// All copy + numbers live here so honesty can be audited in one place.
// $47K is the SAME illustrative archetype figure the pricing card and hero
// X-ray already use — it is not a real/new scan reading.

export interface PipelineLayer {
  n: 1 | 2 | 3 | 4 | 5;
  label: string;
  annotation: string;
}

export const TOKEN_LABEL = "userID";
export const SOURCE_LINE_PREFIX = "counter.WithLabelValues(";
export const SOURCE_LINE_SUFFIX = ")";

export const PIPELINE_LAYERS: PipelineLayer[] = [
  { n: 1, label: "Semgrep", annotation: "candidate label found" },
  { n: 2, label: "DFA", annotation: "no boundedness proof" },
  { n: 3, label: "SSA", annotation: "tainted across calls" },
  { n: 4, label: "Signal classifier", annotation: "TRUE_DANGER" },
  { n: 5, label: "LCFL", annotation: "projected ~1.2M-series blast radius" },
];

export const VERDICT = {
  level: "TRUE_DANGER" as const,
  costLabel: "~$47K/mo projected",
  resolveLine: "Flagged before merge — the ~$47K/mo label never reaches the sink.",
  illustrativeTag: "Illustrative example — not a live telemetry reading.",
};

export const SECTION_COPY = {
  heading: "Five layers. One verdict.",
  subcopy:
    "Watch an unbounded label leave your code and get flagged before it ever reaches the metric sink.",
};
