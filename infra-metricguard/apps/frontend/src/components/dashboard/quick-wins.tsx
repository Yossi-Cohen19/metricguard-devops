"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock, DollarSign, Share2, Trophy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ShareButtons } from "@/components/quick-wins/share-buttons.client";
import { CanvaShareDialog } from "@/components/canva/canva-share-dialog.client";
import type { FindingCardInput } from "@/lib/canva/design-builder";
import type { FindingSummary } from "@/lib/api";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import { costCoverage, costIsStated } from "@/lib/findings/cost-state";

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
      const pa = a.fix_priority_score ?? (costIsStated(a) ? a.estimated_monthly_cost / 10 : Number.NEGATIVE_INFINITY);
      const pb = b.fix_priority_score ?? (costIsStated(b) ? b.estimated_monthly_cost / 10 : Number.NEGATIVE_INFINITY);
      return pb - pa;
    })
    .slice(0, 5);

  const [openFinding, setOpenFinding] = useState<FindingCardInput | null>(null);

  if (top5.length === 0) return null;

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <Trophy aria-hidden="true" className="h-4 w-4 text-severity-medium" />
        <h3 className="text-sm font-semibold">Quick Wins</h3>
        <span className="text-xs text-muted-foreground">— Top findings by fix priority</span>
      </div>
      <div className="space-y-2">
        {top5.map((f, i) => {
          const statedCost = costIsStated(f);
          // Bridge FindingSummary → FindingCardInput (Canva share-card shape).
          // FindingSummary lacks ruleId/title/monthlySavings/snippet/dangerousVar —
          // map rule_id→ruleId, message→title, estimated_monthly_cost→monthlySavings;
          // snippet/dangerousVar default to '' (not yet wired into the Quick Wins payload).
          const finding: FindingCardInput = {
            ruleId: f.rule_id,
            title: f.message,
            monthlySavings: f.estimated_monthly_cost,
            rank: i + 1,
            totalCount: top5.length,
            snippet: "",
            dangerousVar: "",
          };
          return (
            <div
              key={f.id}
              data-testid="quick-win-row"
              className="flex items-center gap-3 rounded-lg border border-border/60 bg-card/50 px-4 py-3 hover:bg-accent/30 transition-colors group"
            >
              <span className="text-sm font-bold text-muted-foreground w-4 shrink-0">{i + 1}</span>
              <Link href={`/findings/${f.id}`} className="flex-1 min-w-0 flex items-center gap-3">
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
                    <CostEstimateValue
                      formattedKnownValue={`$${f.estimated_monthly_cost.toLocaleString()}`}
                      coverage={costCoverage(f)}
                      className="block text-sm font-bold text-severity-critical tabular-nums"
                      unavailableClassName="text-muted-foreground"
                    />
                    <p className="text-[10px] text-muted-foreground">/mo</p>
                  </div>
                  <ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
                </div>
              </Link>
              <div className="flex items-center gap-2 shrink-0">
                {statedCost ? <ShareButtons finding={finding} /> : null}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!statedCost}
                  title={!statedCost ? "Share unavailable while the cost estimate is unavailable" : undefined}
                  onClick={() => statedCost && setOpenFinding(finding)}
                  aria-label="Share to Canva"
                >
                  <Share2 className="h-4 w-4 mr-1" aria-hidden /> Share to Canva
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 text-right">
        <Link href="/findings" className="text-xs text-primary hover:underline underline-offset-4">
          View all findings →
        </Link>
      </div>
      {openFinding && (
        <CanvaShareDialog
          open={!!openFinding}
          finding={openFinding}
          onOpenChange={(o) => !o && setOpenFinding(null)}
        />
      )}
    </div>
  );
}
