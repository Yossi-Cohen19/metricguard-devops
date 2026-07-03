// Pure mapper: FindingDetail → a source→5-layer→sink taint-trace view model.
//
// This is the REAL-reading counterpart to the landing page's illustrative
// `source-to-sink-data.ts`. Every value is derived from the actual finding —
// there is deliberately NO "illustrative" tag. Keep this module pure (no
// React) so the mapping can be unit-tested in isolation.

import type { FindingDetail } from "@/lib/api";

export interface TaintTraceGate {
  n: number;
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

const DEFAULT_LEVEL = "TRUE_DANGER";

function firstText(values: unknown): string {
  if (!Array.isArray(values)) return "";
  const value = values.find((entry) => typeof entry === "string" && entry.trim().length > 0);
  return typeof value === "string" ? value.trim() : "";
}

function dfaEvidence(finding: FindingDetail): string {
  const reason = firstText(finding.evidence?.dfa_reasoning);
  if (reason) return reason;
  const trace = finding.dfa_trace;
  if (trace?.transitions?.length) {
    const transition = trace.transitions[0];
    return [transition.from, transition.trigger, transition.to].filter(Boolean).join(" → ");
  }
  if (trace?.states?.length) return trace.states[trace.states.length - 1] ?? "";
  return "";
}

function ssaEvidence(finding: FindingDetail, taintPath: string[]): string {
  const trace = firstText(finding.evidence?.ssa_trace);
  if (trace) return trace;
  if (taintPath.length > 1) return taintPath.join(" → ");
  return finding.ssa_sink ?? "";
}

function classifierEvidence(finding: FindingDetail): string {
  return [
    finding.classification,
    finding.matched_gate ? `gate ${finding.matched_gate}` : "",
    finding.cardinality_class,
    finding.engine_confidence,
  ].filter(Boolean).join(" · ");
}

function lcflEvidence(finding: FindingDetail): string {
  if (!finding.lcfl_status && !finding.observed_cardinality && !finding.observed_provider) return "";
  const series = typeof finding.observed_cardinality === "number"
    ? `${finding.observed_cardinality.toLocaleString()} series`
    : "";
  return [finding.lcfl_status, series, finding.observed_provider, finding.observed_window]
    .filter(Boolean)
    .join(" · ");
}

export function buildTaintTraceModel(finding: FindingDetail): TaintTraceModel | null {
  const taintPath = Array.isArray(finding.taint_path) ? finding.taint_path : [];
  const dfa = dfaEvidence(finding);
  const ssa = ssaEvidence(finding, taintPath);
  const classifier = classifierEvidence(finding);
  const lcfl = lcflEvidence(finding);
  const sink = finding.ssa_sink || finding.metric_name || finding.label_name || finding.label_or_tag_name || "";

  // A bare rule id is not enough to justify a provenance graphic. Hide the
  // whole section when the upload lacks real evidence/proof fields.
  if (!dfa && !ssa && !classifier && !lcfl) return null;

  // Source line: first taint hop, else file:line. Token (the tainted value
  // that reaches the sink): the label/tag name when available, else the final
  // taint hop, else a generic tainted-var default.
  const sourceLine =
    taintPath.length > 0
      ? taintPath[0]
      : `${finding.file_path}:${finding.start_line}`;

  const token =
    finding.label_name ||
    finding.label_or_tag_name ||
    (taintPath.length > 0
      ? taintPath[taintPath.length - 1]
      : finding.metric_name || "taintedValue");

  const level = finding.classification ?? DEFAULT_LEVEL;

  const rawGates = [
    { label: "Semgrep", annotation: finding.rule_id },
    dfa ? { label: "DFA", annotation: dfa } : null,
    ssa ? { label: "SSA", annotation: ssa } : null,
    classifier ? { label: "Signal classifier", annotation: classifier } : null,
    lcfl ? { label: "LCFL", annotation: lcfl } : { label: "Metric sink", annotation: sink || finding.metric_name },
  ].filter(Boolean) as Array<{ label: string; annotation: string }>;

  const gates: TaintTraceGate[] = rawGates.map((gate, index) => [
    {
      n: index + 1,
      label: gate.label,
      annotation: gate.annotation,
    },
  ]).flat();

  const cost = finding.estimated_monthly_cost ?? 0;
  const costLabel = cost > 0
    ? `~$${cost.toLocaleString()}/mo`
    : "No cost estimate";

  return {
    sourceLine,
    token,
    gates,
    verdict: {
      level,
      costLabel,
    },
  };
}

export function hasTaintTraceEvidence(finding: FindingDetail): boolean {
  return buildTaintTraceModel(finding) !== null;
}
