// Pure mapper: FindingDetail → a source→5-layer→sink taint-trace view model.
//
// This is the REAL-reading counterpart to the landing page's illustrative
// `source-to-sink-data.ts`. Every value is derived from the actual finding —
// there is deliberately NO "illustrative" tag. Keep this module pure (no
// React) so the mapping can be unit-tested in isolation.

import type { FindingDetail } from "@/lib/api";

export interface TaintTraceGate {
  n: 1 | 2 | 3 | 4 | 5;
  label: string;
  annotation: string;
}

export interface TaintTraceVerdict {
  level: string;
  costLabel: string;
}

export interface TaintTraceModel {
  sourceLine: string;
  token: string;
  gates: TaintTraceGate[];
  verdict: TaintTraceVerdict;
}

// Gate labels are FIXED in pipeline order. The signal classifier (gate 4) is
// the verdict gate; LCFL (gate 5) is the live-cardinality blast-radius layer.
const GATE_LABELS: readonly [string, string, string, string, string] = [
  "Semgrep",
  "DFA",
  "SSA",
  "Signal classifier",
  "LCFL",
];

const DEFAULT_LEVEL = "TRUE_DANGER";

export function buildTaintTraceModel(finding: FindingDetail): TaintTraceModel {
  const taintPath = Array.isArray(finding.taint_path) ? finding.taint_path : [];
  const ssaTrace =
    finding.evidence && Array.isArray(finding.evidence.ssa_trace)
      ? finding.evidence.ssa_trace
      : [];

  // Source line: first taint hop, else file:line. Token (the tainted value
  // that reaches the sink): last taint hop, else the label/tag name, else a
  // generic tainted-var default.
  const sourceLine =
    taintPath.length > 0
      ? taintPath[0]
      : `${finding.file_path}:${finding.start_line}`;

  const token =
    taintPath.length > 0
      ? taintPath[taintPath.length - 1]
      : finding.label_name ||
        finding.label_or_tag_name ||
        finding.metric_name ||
        "taintedValue";

  // Gate annotations are CONCISE descriptors of each pipeline layer — the gate
  // rail columns are narrow, so a full evidence.ssa_trace sentence overflows and
  // collides with its neighbours. The detailed ssa_trace + dfa_reasoning are
  // rendered verbatim in the evidence accordion below the trace. `hasSsaTrace`
  // keeps the SSA descriptor honest (cross-call taint) when SSA evidence exists.
  const hasSsaTrace =
    ssaTrace.length > 0 && typeof ssaTrace[0] === "string" && ssaTrace[0].length > 0;
  const ssaAnnotation = hasSsaTrace ? "tainted across calls" : "reaches the sink";

  const level = finding.classification ?? DEFAULT_LEVEL;

  const gates: TaintTraceGate[] = [
    { n: 1, label: GATE_LABELS[0], annotation: "candidate label found" },
    { n: 2, label: GATE_LABELS[1], annotation: "no boundedness proof" },
    { n: 3, label: GATE_LABELS[2], annotation: ssaAnnotation },
    { n: 4, label: GATE_LABELS[3], annotation: level },
    { n: 5, label: GATE_LABELS[4], annotation: "projected blast radius" },
  ];

  const cost = finding.estimated_monthly_cost ?? 0;

  return {
    sourceLine,
    token,
    gates,
    verdict: {
      level,
      costLabel: `~$${cost.toLocaleString()}/mo`,
    },
  };
}
