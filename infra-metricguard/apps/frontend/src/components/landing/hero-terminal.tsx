"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Terminal } from "lucide-react";

type LineType =
  | "cmd"
  | "info"
  | "heading"
  | "cyan"
  | "green-dot"
  | "pro-badge"
  | "warn"
  | "error"
  | "success"
  | "critical"
  | "high"
  | "medium"
  | "low-sev"
  | "info-sev"
  | "red-dot"
  | "yellow-dot"
  | "green-check"
  | "bar"
  | "moneybag"
  | "policy"
  | "blank";

interface TerminalLine {
  text: string;
  type: LineType;
  delay?: number; // custom delay in ms before showing next line
}

// ---------------------------------------------------------------------------
// Modeled after a real scan of a ~2,000-file OSS repo.
// ---------------------------------------------------------------------------
const SCAN_LINES: TerminalLine[] = [
  { text: "$ metricguard scan . --upload --fail-on high", type: "cmd" },
  { text: "", type: "blank", delay: 180 },
  { text: "MetricGuard Enterprise v1.0.0", type: "heading" },
  { text: "22 DFA + 5 SSA engines | 22 languages | 2,063 rules", type: "info" },
  { text: "No source leaves this machine.", type: "green-dot" },
  { text: "", type: "blank", delay: 120 },
  { text: "[1/5] File discovery", type: "cyan" },
  { text: "      2,037 files | 15 workers | Go, TS, Java, Python, C#, +17", type: "info" },
  { text: "[2/5] Candidate rules", type: "cyan" },
  { text: "      211 raw findings across metric labels, tags, and dimensions", type: "info" },
  { text: "[3/5] Deterministic DFA", type: "cyan" },
  { text: "      196 bounded labels suppressed before the report", type: "green-check" },
  { text: "[4/5] SSA taint trace", type: "cyan" },
  { text: "      5 source-to-sink paths verified through application code", type: "success" },
  { text: "[5/5] Financial impact gate", type: "cyan", delay: 240 },
  { text: "      True danger      5 findings      $162/mo", type: "red-dot" },
  { text: "      Needs review    10 findings     ~$325/mo", type: "yellow-dot" },
  { text: "      Noise          196 findings        $0/mo", type: "green-dot" },
  { text: "", type: "blank", delay: 160 },
  { text: "Policy: fail_on >= HIGH", type: "policy" },
  { text: "Result: BLOCKED - 15 high findings before merge", type: "error" },
  { text: "Dashboard: uploaded SARIF, owners routed, blast radius attached", type: "success" },
];

const COLOR_MAP: Record<LineType, string> = {
  cmd: "text-foreground font-bold",
  info: "text-muted-foreground",
  heading: "text-foreground font-bold",
  cyan: "text-cyan-400 font-bold",
  "green-dot": "text-emerald-400",
  "pro-badge": "text-emerald-400",
  warn: "text-yellow-400",
  error: "text-red-400",
  success: "text-emerald-400",
  critical: "text-red-500 font-bold",
  high: "text-yellow-300",
  medium: "text-yellow-500",
  "low-sev": "text-cyan-400",
  "info-sev": "text-gray-400",
  "red-dot": "text-red-400",
  "yellow-dot": "text-yellow-400",
  "green-check": "text-emerald-400",
  bar: "text-muted-foreground",
  moneybag: "text-muted-foreground",
  policy: "text-red-400 font-bold",
  blank: "",
};

const INITIAL_VISIBLE_LINES = 7;

export function HeroTerminal({ className }: { className?: string }) {
  const [visibleLines, setVisibleLines] = useState(INITIAL_VISIBLE_LINES);
  const ref = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;
    let line = INITIAL_VISIBLE_LINES;
    function showNext() {
      if (cancelled) return;
      line++;
      if (line >= SCAN_LINES.length) {
        setVisibleLines(SCAN_LINES.length);
        return;
      }
      setVisibleLines(line);
      const cur = SCAN_LINES[line - 1];
      const nextDelay = cur?.delay ?? (cur?.type === "blank" ? 100 : 180);
      setTimeout(showNext, nextDelay);
    }
    // First line lands at 400ms whether IntersectionObserver fires or not —
    // jsdom + hydration mismatches both must not strand the typewriter.
    const t = setTimeout(showNext, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [visibleLines]);

  return (
    <div
      ref={ref}
      className={`relative overflow-hidden rounded-xl border border-white/10 bg-[#0a0e14] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_0_0_1px_rgba(255,255,255,0.02)] ${className ?? ""}`}
    >
      {/* Top-edge highlight \u2014 subtle 1px gradient sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent"
      />

      {/* Terminal header \u2014 minimal: command + status chips, no traffic lights */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/5 bg-[#0d1117] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-slate-300">
          <Terminal aria-hidden="true" className="h-3 w-3 shrink-0 text-emerald-400/70" />
          <span className="select-none text-emerald-400/70">$</span>
          <code className="truncate">metricguard scan .</code>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center rounded border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-300">
            Enterprise
          </span>
          <span className="inline-flex items-center rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
            22 langs
          </span>
          <span className="inline-flex items-center rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
            2,063 rules
          </span>
        </div>
      </div>

      {/* Terminal body */}
      <div
        ref={bodyRef}
        data-testid="hero-terminal-body"
        className="min-h-[420px] max-h-[520px] overflow-auto bg-[#0a0e14] p-5 font-mono text-[12px] leading-relaxed"
      >
        {SCAN_LINES.slice(0, visibleLines).map((line, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.12 }}
            className={`${COLOR_MAP[line.type]} whitespace-pre`}
          >
            {line.text || "\u00A0"}
          </motion.div>
        ))}
        {visibleLines > 0 && visibleLines < SCAN_LINES.length && (
          <span className="inline-block w-2 h-4 bg-primary/70 animate-pulse" />
        )}
      </div>
    </div>
  );
}
