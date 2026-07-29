// Single source of truth for the "Source → 5-layer → Sink" landing section.
// All copy + numbers live here so honesty can be audited in one place.
// The cost claim is a calculator-derived illustrative example. Inputs live in
// IMPACT_EXAMPLE so pricing, docs, OG, and this section do not drift.
import { IMPACT_EXAMPLE, formatUsd } from "@/lib/impact-methodology";

// `icon` is a Lucide icon name resolved in the client component's ICONS map.
// `caption` is a one-word role badge above each layer label. `tone` selects
// the accent ramp: "scan" (cyan/primary) for the analysis layers, "danger"
// (rose) for the verdict layer that flips the label to TRUE_DANGER.
// `explainer` is the customer-facing copy shown when the layer's (?) is opened
// — kept here so every claim about what each layer does is auditable in one
// place. LCFL's explainer must keep the "no connection → estimate" honesty.
export interface PipelineLayer {
  n: 1 | 2 | 3 | 4 | 5;
  label: string;
  annotation: string;
  caption: string;
  icon: "scan" | "flow" | "taint" | "verdict" | "radar";
  tone: "scan" | "danger";
  explainer: string;
  // The verdict layer (4) sets this to show the classifier's three possible
  // outcomes colour-coded; other layers leave it undefined and use `annotation`.
  verdicts?: { label: string; tone: "danger" | "review" | "noise" }[];
}

export const TOKEN_LABEL = "userID";
export const SOURCE_LINE_PREFIX = "counter.WithLabelValues(";
export const SOURCE_LINE_SUFFIX = ")";

export const PIPELINE_LAYERS: PipelineLayer[] = [
  {
    n: 1,
    label: "Semgrep",
    annotation: "candidate label found",
    caption: "Pattern scan",
    icon: "scan",
    tone: "scan",
    explainer:
      "2,000+ rules across 22 languages flag every label, tag and dimension that could carry an unbounded value — high-recall by design, so nothing slips past.",
  },
  {
    n: 2,
    label: "DFA",
    annotation: "no boundedness proof",
    caption: "Data-flow",
    icon: "flow",
    tone: "scan",
    explainer:
      "22 language engines trace each candidate to where it's defined and try to prove it bounded — an enum, a constant, a closed set. No proof, and it survives to the next layer.",
  },
  {
    n: 3,
    label: "SSA",
    annotation: "tainted across calls",
    caption: "Inter-procedural",
    icon: "taint",
    tone: "scan",
    explainer:
      "Single-static-assignment taint engines follow the value across function and file boundaries — Go SSA-IR, Eclipse JDT, Roslyn, the TypeScript Compiler API and Python AST — catching labels that look safe locally but are tainted three calls away.",
  },
  {
    n: 4,
    label: "Signal classifier",
    annotation: "TRUE_DANGER",
    caption: "Verdict",
    icon: "verdict",
    tone: "danger",
    explainer:
      "16 gates and 80+ heuristics, plus the fp_proof boundedness prover, sort every survivor into TRUE_DANGER, NEEDS_REVIEW or NOISE. The great majority of candidates are proven safe and suppressed here — so you only see what matters.",
    verdicts: [
      { label: "TRUE_DANGER", tone: "danger" },
      { label: "NEEDS_REVIEW", tone: "review" },
      { label: "NOISE", tone: "noise" },
    ],
  },
  {
    n: 5,
    label: "LCFL",
    annotation: "projected ~1.2M-series blast radius",
    caption: "Live cardinality",
    icon: "radar",
    tone: "scan",
    explainer:
      "Connect dashboard-managed Prometheus, Datadog, CloudWatch, GCP, Azure, Mimir, Tempo, SigNoz, and the OTel router. LCFL counts real active series and projects monthly cost; with no connection, the figure shown is a conservative archetype estimate — not live telemetry.",
  },
];

export const VERDICT = {
  level: "TRUE_DANGER" as const,
  costLabel: `${formatUsd(IMPACT_EXAMPLE.monthlyCostUsd)}/mo modeled`,
  resolveLine: `Flagged before merge - modeled as ${IMPACT_EXAMPLE.cardinality.toLocaleString()} ${IMPACT_EXAMPLE.label} values at $${IMPACT_EXAMPLE.unitPriceUsd.toFixed(2)}/series/mo.`,
  illustrativeTag: "Illustrative calculator example - not a live telemetry reading.",
};

export const SECTION_COPY = {
  heading: "Five layers. One verdict.",
  subcopy:
    "See how one unbounded label gets caught — layer by layer — before it reaches the metric sink.",
  // Eyebrow that frames the animated walkthrough as a SINGLE illustrative
  // example, kept distinct from the corpus-wide benchmark band above the section.
  demoTag: "DEMO · one label's journey",
};
