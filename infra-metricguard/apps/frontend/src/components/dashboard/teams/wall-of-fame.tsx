import { CheckCircle2, Trophy } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { rankResolved, type ResolvedTeam } from "@/lib/teams/resolved";

export interface WallOfFameProps {
  teams: ResolvedTeam[];
}

export function WallOfFame({ teams }: WallOfFameProps) {
  const ranked = rankResolved(teams);
  return (
    <Card data-accent="ok" className="border-mg-ok/30">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2 text-mg-ok">
          <Trophy aria-hidden="true" className="h-4 w-4" />
          Wall of Fame
          <span className="text-xs font-normal text-muted-foreground">(last 90 days)</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {ranked.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No fixes shipped yet — be the first team on the wall.
          </p>
        ) : (
          <ol className="space-y-3">
            {ranked.map((t, i) => (
              <li key={t.name} className="flex items-center justify-between border-b border-border/40 pb-2 last:border-0 last:pb-0">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-mg-ok">#{i + 1}</span>
                    <span className="font-medium">{t.display_name}</span>
                    <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-mg-ok" />
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    ${t.resolved_cost_per_month.toLocaleString()} eliminated · {t.findings_closed} findings closed · {t.median_days_to_fix} days median time-to-fix
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
