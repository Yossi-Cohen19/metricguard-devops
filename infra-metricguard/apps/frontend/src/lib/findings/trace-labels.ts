const VERDICT_LABELS: Record<string, string> = {
  true_danger: "True danger",
  truedanger: "True danger",
  needs_review: "Needs review",
  needsreview: "Needs review",
  noise: "Noise",
  false_positive: "False positive",
  falsepositive: "False positive",
  confirmed: "Confirmed",
};

const GATE_LABELS: Record<string, string> = {
  heuristic: "heuristic gate",
  ssa: "SSA gate",
  ssa_validated: "SSA validated gate",
  signal_classifier: "signal classifier gate",
  dfa: "DFA gate",
  lcfl: "live cardinality gate",
};

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function titleCaseToken(value: string): string {
  return value
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => {
      const upper = part.toUpperCase();
      if (upper === "SSA" || upper === "DFA" || upper === "LCFL" || upper === "API") {
        return upper;
      }
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(" ");
}

export function humanizeTraceToken(value: string | null | undefined): string {
  const raw = value?.trim();
  if (!raw) return "";
  const normalized = normalizeToken(raw);
  return VERDICT_LABELS[normalized] ?? GATE_LABELS[normalized] ?? titleCaseToken(raw);
}

export function humanizeClassifierSignal(
  classification: string | null | undefined,
  matchedGate?: string | null,
): string {
  const raw = classification?.trim();
  if (!raw && !matchedGate?.trim()) return "";

  let verdict = raw ?? "";
  let gate = matchedGate?.trim() ?? "";
  if (raw?.includes(":")) {
    const [gatePart, verdictPart] = raw.split(/:(.+)/);
    if (verdictPart?.trim()) {
      gate ||= gatePart.trim();
      verdict = verdictPart.trim();
    }
  }

  const verdictLabel = humanizeTraceToken(verdict);
  const gateLabel = gate
    ? (GATE_LABELS[normalizeToken(gate)] ?? `${humanizeTraceToken(gate).toLowerCase()} gate`)
    : "";

  return [verdictLabel, gateLabel].filter(Boolean).join(" · ");
}
