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
  // --- Command ---
  { text: "$ metricguard scan .", type: "cmd" },
  { text: "", type: "blank", delay: 200 },

  // --- Header ---
  { text: "  MetricGuard Enterprise v1.0.0", type: "heading" },
  { text: "  Shift-Left FinOps Scanner", type: "info" },
  { text: "  22 DFA + 5 SSA engines | 22 langs | 2,063 rules", type: "info" },
  { text: "", type: "blank", delay: 150 },

  // --- File Discovery ---
  { text: "\u2500\u2500 File Discovery \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500", type: "cyan" },
  { text: "  2,037 files  |  15 workers", type: "info" },
  { text: "    JavaScript  1,431    Kotlin    682", type: "info" },
  { text: "    C++           501    TypeScript 120", type: "info" },
  { text: "    JSON           72    Java       42", type: "info" },
  { text: "    Python         41    Shell      29", type: "info" },
  { text: "    Ruby           19    +5 more", type: "info" },
  { text: "", type: "blank", delay: 100 },

  // --- Active Engines ---
  { text: "\u2500\u2500 Active Engines \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500", type: "cyan" },
  { text: "  \u25CF Semgrep            2,063 rules, 22 langs", type: "green-dot" },
  { text: "  \u25CF YAML / JSON / TOML  20+ platforms", type: "green-dot" },
  { text: "  \u25CF DFA Engines (22)   12 tree-sitter + 10 other", type: "green-dot" },
  { text: "  \u25CF Python SSA         Cross-module taint", type: "green-dot" },
  { text: "  \u25CF Cloud SDK          AWS, GCP, Azure", type: "green-dot" },
  { text: "  \u25CF SSA Taint (5)      Go, TS/JS, C#, Java, Python", type: "green-dot" },
  { text: "", type: "blank", delay: 100 },

  // --- Scan Progress ---
  { text: "\u2500\u2500 Scan Progress \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500", type: "cyan" },
  { text: "  Scanning  \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588  4777/4777  353.37s", type: "success", delay: 600 },
  { text: "", type: "blank", delay: 200 },

  // --- Scan Complete ---
  { text: "\u2500\u2500 MetricGuard Enterprise \u2014 Scan Complete \u2500\u2500\u2500\u2500", type: "cyan" },
  { text: "", type: "blank", delay: 80 },
  { text: "  Files scanned      2,037", type: "info" },
  { text: "  Scan duration    353.37s", type: "info" },
  { text: "  Total findings       211", type: "heading" },
  { text: "", type: "blank", delay: 80 },

  // --- Severity Breakdown ---
  { text: "  CRITICAL   \u2588                                  0", type: "critical" },
  { text: "  HIGH       \u2588\u2588\u2588\u2588\u2588                             15", type: "high" },
  { text: "  MEDIUM     \u2588\u2588\u2588\u2588\u2588\u2588\u2588                           18", type: "medium" },
  { text: "  LOW                                           0", type: "low-sev" },
  { text: "  INFO       \u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588\u2588   178", type: "info-sev" },
  { text: "", type: "blank", delay: 100 },

  // --- Signal Quality ---
  { text: "\u2500\u2500 Signal Quality (DFA Analysis) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500", type: "cyan" },
  { text: "  \u25CF  True Danger        5 findings   $162/mo", type: "red-dot" },
  { text: "  \u25CF  Needs review      10 findings  ~$325/mo", type: "yellow-dot" },
  { text: "  \u2705 Noise suppressed  196 findings", type: "green-check" },
  { text: "", type: "blank", delay: 80 },
  { text: "  \u2588\u2588 \u2593\u2593\u2593\u2593 \u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591\u2591", type: "bar" },
  { text: "  7% review                    93% noise", type: "success" },
  { text: "", type: "blank", delay: 80 },
  { text: "  \uD83D\uDCB0 Verified blast radius: $162/mo across 5 true danger findings", type: "moneybag" },
  { text: "", type: "blank", delay: 150 },

  // --- Policy ---
  { text: "\u26A0\uFE0F  Alert: findings at or above 'high' severity detected.", type: "warn" },
  { text: "", type: "blank", delay: 80 },
  { text: "\u2500\u2500 Policy Violations \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500", type: "policy" },
  { text: "  \u25CF fail_on: 15 finding(s) at or above HIGH: 15 HIGH", type: "error" },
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

export function HeroTerminal({ className }: { className?: string }) {
  const [visibleLines, setVisibleLines] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;
    let line = 0;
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
        data-testid="hero-terminal-body"
        className="bg-[#0a0e14] p-5 font-mono text-[12px] leading-relaxed overflow-x-auto min-h-[480px]"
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
