"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useInView } from "framer-motion";
import { Terminal } from "lucide-react";

interface TerminalLine {
  text: string;
  type: "cmd" | "info" | "warn" | "error" | "success" | "blank";
}

const SCAN_LINES: TerminalLine[] = [
  { text: "$ pip install metricguard", type: "cmd" },
  { text: "Successfully installed metricguard-1.0.0", type: "info" },
  { text: "", type: "blank" },
  { text: "$ metricguard scan .", type: "cmd" },
  { text: "[scan] Loaded 1,910 rules for 22 languages", type: "info" },
  { text: "[scan] Scanning 1,247 files across 3 services...", type: "info" },
  { text: "", type: "blank" },
  { text: "  CRITICAL  src/billing/track.go:18 \u2014 MG-GO-003", type: "error" },
  { text: '           counter.With(Labels{"txn_id": txnID}).Inc()', type: "error" },
  { text: "           \u2192 UUID in metric label \u2014 cardinality explosion", type: "error" },
  { text: "           \u2192 Est. impact: $47,000/mo (1M txns \u00D7 $0.047/series)", type: "error" },
  { text: "", type: "blank" },
  { text: "  HIGH  src/metrics/api.py:42 \u2014 MG-PY-001", type: "warn" },
  { text: "           counter.labels(user_id=request.user.id).inc()", type: "warn" },
  { text: "           \u2192 unbounded runtime value as Prometheus label", type: "warn" },
  { text: "           \u2192 Est. impact: $4,200/mo (100K users \u00D7 $0.042/series)", type: "warn" },
  { text: "", type: "blank" },
  { text: "\u2713 Scan complete: 2 findings in 1,247 files", type: "success" },
  { text: "\u2713 Estimated monthly savings: $51,200 if resolved", type: "success" },
];

const COLOR_MAP: Record<TerminalLine["type"], string> = {
  cmd: "text-[hsl(var(--foreground))]",
  info: "text-[hsl(var(--muted-foreground))]",
  warn: "text-yellow-400",
  error: "text-red-400",
  success: "text-emerald-400",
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
    const interval = setInterval(() => {
      line++;
      if (line >= SCAN_LINES.length) {
        clearInterval(interval);
        setVisibleLines(SCAN_LINES.length);
        return;
      }
      setVisibleLines(line);
    }, SCAN_LINES[line]?.type === "blank" ? 150 : 280);

    return () => clearInterval(interval);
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
      <div className="bg-[#0a0e14] p-5 font-mono text-[13px] leading-relaxed overflow-x-auto min-h-[380px]">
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
        {visibleLines < SCAN_LINES.length && isInView && (
          <span className="inline-block w-2 h-4 bg-[hsl(var(--primary))]/70 animate-pulse" />
        )}
      </div>
    </div>
  );
}
