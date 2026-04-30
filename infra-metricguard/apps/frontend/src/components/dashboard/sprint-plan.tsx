import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { FindingSummary } from "@/lib/api";

interface Props {
  findings: FindingSummary[];
}

const EFFORT_ORDER = ["TRIVIAL", "SIMPLE", "MODERATE", "COMPLEX"];

const effortMeta: Record<string, { label: string; color: string; badgeVariant: "low" | "info" | "medium" | "high" }> = {
  TRIVIAL: { label: "Trivial", color: "text-severity-resolved", badgeVariant: "low" },
  SIMPLE: { label: "Simple", color: "text-severity-low", badgeVariant: "low" },
  MODERATE: { label: "Moderate", color: "text-severity-medium", badgeVariant: "medium" },
  COMPLEX: { label: "Complex", color: "text-severity-critical", badgeVariant: "high" },
};

export function SprintPlan({ findings }: Props) {
  const open = findings.filter((f) => f.status === "open");

  // Group by fix_effort, put "unknown" last
  const bucketed = EFFORT_ORDER.reduce<Record<string, FindingSummary[]>>((acc, effort) => {
    acc[effort] = open.filter((f) => f.fix_effort === effort);
    return acc;
  }, {});
  const unknown = open.filter((f) => !f.fix_effort);

  const totalSavings = open.reduce((s, f) => s + f.estimated_monthly_cost, 0);
  const totalMinutes = open.reduce((s, f) => s + (f.estimated_fix_minutes ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Summary strip */}
      <div className="flex flex-wrap gap-4 rounded-xl border border-border bg-card/50 px-5 py-4 text-sm">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-wider">Open findings</p>
          <p className="text-2xl font-bold tabular-nums mt-0.5">{open.length}</p>
        </div>
        <div className="border-l border-border pl-4">
          <p className="text-xs text-muted-foreground uppercase tracking-wider">Total savings</p>
          <p className="text-2xl font-bold tabular-nums text-severity-critical mt-0.5">${totalSavings.toLocaleString()}/mo</p>
        </div>
        {totalMinutes > 0 && (
          <div className="border-l border-border pl-4">
            <p className="text-xs text-muted-foreground uppercase tracking-wider">Est. fix time</p>
            <p className="text-2xl font-bold tabular-nums mt-0.5">
              {totalMinutes >= 60 ? `${Math.round(totalMinutes / 60)}h ${totalMinutes % 60}m` : `${totalMinutes}m`}
            </p>
          </div>
        )}
      </div>

      {/* Effort buckets */}
      {[...EFFORT_ORDER, "_unknown"].map((effort) => {
        const bucket = effort === "_unknown" ? unknown : bucketed[effort];
        if (!bucket || bucket.length === 0) return null;

        const meta = effortMeta[effort] ?? { label: "Unknown effort", color: "text-muted-foreground", badgeVariant: "info" as const };
        const bucketSavings = bucket.reduce((s, f) => s + f.estimated_monthly_cost, 0);
        const bucketMinutes = bucket.reduce((s, f) => s + (f.estimated_fix_minutes ?? 0), 0);

        return (
          <div key={effort}>
            <div className="flex items-center gap-3 mb-3">
              <h3 className={`text-sm font-semibold ${meta.color}`}>{meta.label}</h3>
              <span className="text-xs text-muted-foreground">{bucket.length} finding{bucket.length !== 1 ? "s" : ""}</span>
              {bucketSavings > 0 && (
                <span className="text-xs text-severity-critical font-medium ml-auto">${bucketSavings.toLocaleString()}/mo savings</span>
              )}
              {bucketMinutes > 0 && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock aria-hidden="true" className="h-3 w-3" />
                  ~{bucketMinutes >= 60 ? `${Math.round(bucketMinutes / 60)}h` : `${bucketMinutes}m`}
                </span>
              )}
            </div>
            <div className="space-y-2">
              {bucket.map((f) => (
                <Link
                  key={f.id}
                  href={`/findings/${f.id}`}
                  className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/50 px-4 py-3 hover:bg-accent/30 transition-colors group"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <code className="text-xs font-mono">{f.rule_id}</code>
                      <Badge variant={f.severity as "critical" | "high" | "medium" | "low" | "info"} className="text-[10px] py-0">
                        {f.severity}
                      </Badge>
                      {f.estimated_fix_minutes && (
                        <span className="text-[10px] text-muted-foreground">~{f.estimated_fix_minutes}m</span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">{f.repository} · {f.file_path}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-sm font-bold text-severity-critical tabular-nums">${f.estimated_monthly_cost.toLocaleString()}</span>
                    <ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                  </div>
                </Link>
              ))}
            </div>
          </div>
        );
      })}

      {open.length === 0 && (
        <p className="text-center text-sm text-muted-foreground py-12">No open findings to plan.</p>
      )}
    </div>
  );
}
