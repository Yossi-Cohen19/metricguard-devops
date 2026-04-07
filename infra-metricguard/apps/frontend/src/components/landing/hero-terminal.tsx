"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useInView } from "framer-motion";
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
// Realistic scan output based on actual MetricGuard PRO scanner
// Modeled after a real scan of a ~2,000-file OSS repo
// ---------------------------------------------------------------------------
const SCAN_LINES: TerminalLine[] = [
  // --- Command ---
  { text: "$ metricguard scan .", type: "cmd" },
  { text: "", type: "blank", delay: 200 },

  // --- Header ---
  { text: "  MetricGuard PRO v1.0.0", type: "heading" },
  { text: "  Shift-Left FinOps Scanner", type: "info" },
  { text: "  22 DFA + 5 SSA engines | 22 langs | 1,910 rules", type: "info" },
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
  { text: "  \u25CF Semgrep AST       1,910 rules, 22 langs", type: "green-dot" },
  { text: "  \u25CF YAML / JSON / TOML  20+ platforms", type: "green-dot" },
  { text: "  \u25CF DFA Engines (22)   Tree-sitter bounded proof", type: "green-dot" },
  { text: "  \u25CF Python SSA         Cross-module taint", type: "green-dot" },
  { text: "  \u25CF Cloud SDK          AWS, GCP, Azure", type: "green-dot" },
  { text: "  \u25CF SSA Taint (4)      Go, TS/JS, C#, Java  ENTERPRISE", type: "pro-badge" },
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
  { text: "\u2500\u2500 Signal Quality (PRO DFA Analysis) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500", type: "cyan" },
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
  cmd: "text-[hsl(var(--foreground))] font-bold",
  info: "text-[hsl(var(--muted-foreground))]",
  heading: "text-[hsl(var(--foreground))] font-bold",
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
  bar: "text-[hsl(var(--muted-foreground))]",
  moneybag: "text-[hsl(var(--muted-foreground))]",
  policy: "text-red-400 font-bold",
  blank: "",
};

export function HeroTerminal({ className }: { className?: string }) {
  const [visibleLines, setVisibleLines] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const isInView = useInView(ref, { once: true, margin: "-50px" });
  const started = useRef(false);

  useEffect(() => {
    if (!isInView || started.current) return;
    started.current = true;

    let line = 0;
    function showNext() {
      line++;
      if (line >= SCAN_LINES.length) {
        setVisibleLines(SCAN_LINES.length);
        return;
      }
      setVisibleLines(line);
      const currentLine = SCAN_LINES[line - 1];
      const nextDelay = currentLine?.delay ?? (currentLine?.type === "blank" ? 100 : 180);
      setTimeout(showNext, nextDelay);
    }
    setTimeout(showNext, 400);
  }, [isInView]);

  return (
    <div ref={ref} className={`overflow-hidden rounded-xl border border-[hsl(var(--border))] shadow-2xl ${className || ""}`}>
      {/* Terminal header */}
      <div className="flex items-center gap-2 border-b border-[hsl(var(--border))]/50 bg-[#0d1117] px-4 py-2.5">
        <div className="flex gap-1.5">
          <div className="h-3 w-3 rounded-full bg-red-500/80" />
          <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
          <div className="h-3 w-3 rounded-full bg-green-500/80" />
        </div>
        <div className="ml-3 flex items-center gap-1.5 text-xs text-[hsl(var(--muted-foreground))]">
          <Terminal className="h-3 w-3" />
          <span>metricguard</span>
        </div>
      </div>

      {/* Terminal body */}
      <div className="bg-[#0a0e14] p-5 font-mono text-[12px] leading-relaxed overflow-x-auto min-h-[480px]">
        {SCAN_LINES.slice(0, visibleLines).map((line, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.12 }}
            className={`${COLOR_MAP[line.type]} whitespace-pre`}
          >
            {line.type === "pro-badge" ? (
              <>
                {line.text.replace("  PRO", "")}
                <span className="ml-1 inline-block rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white leading-none align-middle">
                  PRO
                </span>
              </>
            ) : line.text || "\u00A0"}
          </motion.div>
        ))}
        {visibleLines < SCAN_LINES.length && isInView && (
          <span className="inline-block w-2 h-4 bg-[hsl(var(--primary))]/70 animate-pulse" />
        )}
      </div>
    </div>
  );
}
