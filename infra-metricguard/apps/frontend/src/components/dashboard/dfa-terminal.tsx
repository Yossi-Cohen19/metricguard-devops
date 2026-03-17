"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Terminal } from "lucide-react";

interface DFATrace {
  states: string[];
  transitions: { from: string; to: string; trigger: string }[];
}

interface Props {
  trace: DFATrace;
  engineName: string;
  engineVersion: string;
}

export function DFATerminal({ trace, engineName, engineVersion }: Props) {
  const [visibleLines, setVisibleLines] = useState(0);

  // Build terminal output lines
  const lines: { text: string; type: "info" | "step" | "alert" | "success" }[] = [
    { text: `$ metricguard scan --engine=${engineName} --version=${engineVersion}`, type: "info" },
    { text: `[DFA] Initializing state machine (${trace.states.length} states)...`, type: "info" },
    ...trace.transitions.map((t, i) => ({
      text: `[DFA] ${trace.states[i]} → ${trace.states[i + 1]}  (trigger: ${t.trigger})`,
      type: (i === trace.transitions.length - 1 ? "alert" : "step") as "step" | "alert",
    })),
    { text: `[DFA] Final state: ${trace.states[trace.states.length - 1]} — VIOLATION DETECTED`, type: "alert" },
    { text: `[DFA] Confidence: HIGH — generating remediation...`, type: "success" },
  ];

  useEffect(() => {
    if (visibleLines >= lines.length) return;
    const timer = setTimeout(() => setVisibleLines((v) => v + 1), 300);
    return () => clearTimeout(timer);
  }, [visibleLines, lines.length]);

  const colorMap = {
    info: "text-muted-foreground",
    step: "text-primary",
    alert: "text-red-400",
    success: "text-emerald-400",
  };

  return (
    <div className="overflow-hidden rounded-lg border bg-[#0a0e14]">
      {/* Terminal header */}
      <div className="flex items-center gap-2 border-b border-border/50 bg-[#0d1117] px-4 py-2">
        <div className="flex gap-1.5">
          <div className="h-3 w-3 rounded-full bg-red-500/80" />
          <div className="h-3 w-3 rounded-full bg-yellow-500/80" />
          <div className="h-3 w-3 rounded-full bg-green-500/80" />
        </div>
        <div className="flex items-center gap-1.5 ml-3 text-xs text-muted-foreground">
          <Terminal className="h-3 w-3" />
          <span>DFA Engine Trace</span>
        </div>
      </div>

      {/* Terminal body */}
      <div className="p-4 font-mono text-xs leading-relaxed overflow-x-auto min-h-[200px]">
        {lines.slice(0, visibleLines).map((line, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, x: -5 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.15 }}
            className={`${colorMap[line.type]} whitespace-pre`}
          >
            {line.text}
          </motion.div>
        ))}
        {visibleLines < lines.length && (
          <span className="inline-block w-2 h-4 bg-primary/70 animate-pulse" />
        )}
      </div>
    </div>
  );
}
