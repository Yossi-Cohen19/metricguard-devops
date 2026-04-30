"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Activity, CheckCircle2, Scan, AlertTriangle } from "lucide-react";

interface ActivityItem {
  id: string;
  message: string;
  type: "scan" | "finding" | "resolved";
  time: string;
}

const DEMO_ACTIVITIES: ActivityItem[] = [
  { id: "1", message: "Scanning billing-service (142 metrics)...", type: "scan", time: "2s ago" },
  { id: "2", message: "Critical: high-cardinality-metric in prometheus.go", type: "finding", time: "5s ago" },
  { id: "3", message: "Resolved: unused-metric-export in payment.go", type: "resolved", time: "12s ago" },
  { id: "4", message: "Scanning data-pipeline (89 trace spans)...", type: "scan", time: "18s ago" },
  { id: "5", message: "High: unbounded-trace-attribute in tracing.go", type: "finding", time: "24s ago" },
  { id: "6", message: "Scanning user-service (67 metrics)...", type: "scan", time: "31s ago" },
  { id: "7", message: "Resolved: stale-metric-series in http.go", type: "resolved", time: "38s ago" },
  { id: "8", message: "Verified 2,847 metric definitions across 12 repos", type: "scan", time: "45s ago" },
];

const typeConfig = {
  scan: { icon: Scan, color: "text-primary" },
  finding: { icon: AlertTriangle, color: "text-severity-high" },
  resolved: { icon: CheckCircle2, color: "text-severity-resolved" },
};

export function LiveActivity() {
  const [activities, setActivities] = useState(DEMO_ACTIVITIES.slice(0, 5));
  const [index, setIndex] = useState(5);

  // Simulate live feed by rotating activities
  useEffect(() => {
    const interval = setInterval(() => {
      setIndex((prev) => {
        const next = (prev + 1) % DEMO_ACTIVITIES.length;
        setActivities((current) => [
          DEMO_ACTIVITIES[next],
          ...current.slice(0, 4),
        ]);
        return next;
      });
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Activity className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-medium">Live Activity</h3>
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
        </span>
      </div>

      <div className="space-y-1">
        <AnimatePresence mode="popLayout">
          {activities.map((item) => {
            const config = typeConfig[item.type];
            return (
              <motion.div
                key={item.id + item.time}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.3 }}
                className="flex items-start gap-2 rounded-md px-2 py-1.5"
              >
                <config.icon className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${config.color}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-foreground/80 truncate">{item.message}</p>
                </div>
                <span className="text-[10px] text-muted-foreground shrink-0">{item.time}</span>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
}
