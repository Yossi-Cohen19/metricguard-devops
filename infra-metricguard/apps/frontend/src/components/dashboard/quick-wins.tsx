import Link from "next/link";
import { ArrowRight, Clock, DollarSign, Trophy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { FindingSummary } from "@/lib/api";

interface Props {
  findings: FindingSummary[];
}

const effortColor: Record<string, string> = {
  TRIVIAL: "text-severity-resolved",
  SIMPLE: "text-severity-low",
  MODERATE: "text-severity-medium",
  COMPLEX: "text-severity-critical",
};

export function QuickWins({ findings }: Props) {
  // Top 5 by fix_priority_score, falling back to estimated cost
  const top5 = [...findings]
    .filter((f) => f.status === "open")
    .sort((a, b) => {
      const pa = a.fix_priority_score ?? a.estimated_monthly_cost / 10;
      const pb = b.fix_priority_score ?? b.estimated_monthly_cost / 10;
      return pb - pa;
    })
    .slice(0, 5);

  if (top5.length === 0) return null;

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Trophy aria-hidden="true" className="h-4 w-4 text-severity-medium" />
        <h3 className="text-sm font-semibold">Quick Wins</h3>
        <span className="text-xs text-muted-foreground">— Top findings by fix priority</span>
      </div>
      <div className="space-y-2">
        {top5.map((f, i) => (
          <Link
            key={f.id}
            href={`/findings/${f.id}`}
            className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/50 px-4 py-3 hover:bg-accent/30 transition-colors group"
          >
            <span className="text-sm font-bold text-muted-foreground w-4 shrink-0">{i + 1}</span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <code className="text-xs font-mono text-foreground">{f.rule_id}</code>
                <Badge variant="outline" className="text-[10px] py-0">{f.severity}</Badge>
                {f.fix_effort && (
                  <span className={`text-[10px] font-medium ${effortColor[f.fix_effort] ?? "text-muted-foreground"}`}>
                    {f.fix_effort}{f.estimated_fix_minutes ? ` ~${f.estimated_fix_minutes}m` : ""}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5">{f.repository} · {f.file_path}</p>
            </div>
            <div className="flex items-center gap-3 shrink-0 text-right">
              <div>
                <p className="text-sm font-bold text-severity-critical tabular-nums">${f.estimated_monthly_cost.toLocaleString()}</p>
                <p className="text-[10px] text-muted-foreground">/mo</p>
              </div>
              <ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </div>
          </Link>
        ))}
      </div>
      <div className="mt-2 text-right">
        <Link href="/findings" className="text-xs text-primary hover:underline underline-offset-4">
          View all findings →
        </Link>
      </div>
    </div>
  );
}
