// Single source of truth for the "Source → 5-layer → Sink" landing section.
// All copy + numbers live here so honesty can be audited in one place.
// $47K is the SAME illustrative archetype figure the pricing card and hero
// X-ray already use — it is not a real/new scan reading.

// `icon` is a Lucide icon name resolved in the client component's ICONS map.
// `caption` is a one-word role badge above each layer label. `tone` selects
// the accent ramp: "scan" (cyan/primary) for the analysis layers, "danger"
// (rose) for the verdict layer that flips the label to TRUE_DANGER.
export interface PipelineLayer {
  n: 1 | 2 | 3 | 4 | 5;
  label: string;
  annotation: string;
  caption: string;
  icon: "scan" | "flow" | "taint" | "verdict" | "radar";
  tone: "scan" | "danger";
}

export const TOKEN_LABEL = "userID";
export const SOURCE_LINE_PREFIX = "counter.WithLabelValues(";
export const SOURCE_LINE_SUFFIX = ")";

export const PIPELINE_LAYERS: PipelineLayer[] = [
  { n: 1, label: "Semgrep", annotation: "candidate label found", caption: "Pattern scan", icon: "scan", tone: "scan" },
  { n: 2, label: "DFA", annotation: "no boundedness proof", caption: "Data-flow", icon: "flow", tone: "scan" },
  { n: 3, label: "SSA", annotation: "tainted across calls", caption: "Inter-procedural", icon: "taint", tone: "scan" },
  { n: 4, label: "Signal classifier", annotation: "TRUE_DANGER", caption: "Verdict", icon: "verdict", tone: "danger" },
  { n: 5, label: "LCFL", annotation: "projected ~1.2M-series blast radius", caption: "Live cardinality", icon: "radar", tone: "scan" },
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
