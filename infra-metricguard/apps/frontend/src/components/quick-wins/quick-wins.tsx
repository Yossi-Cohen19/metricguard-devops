import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { QuickWinShareButton } from '@/components/quick-wins/share-buttons.client';
import { QuickWinsStagger } from '@/components/quick-wins/quick-wins-stagger.client';
import { CostEstimateValue } from '@/components/findings/cost-estimate-value';
import { costCoverage, costIsStated } from '@/lib/findings/cost-state';

export type QuickWin = {
  id: string;
  ruleId: string;
  title: string;
  savedPerMo: number;
  costWithheld?: boolean | null;
  effort: 'Low' | 'Med' | 'High';
  findingId: string;
};

const EFFORT_WEIGHT: Record<QuickWin['effort'], number> = { Low: 1, Med: 2, High: 4 };
const EFFORT_VARIANT: Record<QuickWin['effort'], 'default' | 'secondary' | 'destructive'> = {
  Low: 'default',
  Med: 'secondary',
  High: 'destructive',
};

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;

export function QuickWins({ items }: { items: QuickWin[] }) {
  const ranked = [...items]
    .map((w) => ({
      ...w,
      roi: costIsStated({ estimated_monthly_cost: w.savedPerMo, cost_withheld: w.costWithheld })
        ? w.savedPerMo / EFFORT_WEIGHT[w.effort]
        : null,
    }))
    .sort((a, b) => (b.roi ?? Number.NEGATIVE_INFINITY) - (a.roi ?? Number.NEGATIVE_INFINITY))
    .slice(0, 5);

  return (
    <QuickWinsStagger>
      {ranked.map((w, i) => (
        <div key={w.id} className="flex items-center gap-3 px-4 py-3 text-sm">
          <span className="w-8 font-mono text-xs text-muted-foreground tabular-nums">#{i + 1}</span>
          <div className="flex-1 min-w-0">
            <div className="font-mono text-xs text-muted-foreground">{w.ruleId}</div>
            <div className="truncate">{w.title}</div>
          </div>
          <CostEstimateValue
            formattedKnownValue={`${fmtUsd(w.savedPerMo)}/mo`}
            coverage={costCoverage({ estimated_monthly_cost: w.savedPerMo, cost_withheld: w.costWithheld })}
            className="w-48 text-right font-mono tabular-nums text-emerald-500"
            unavailableClassName="text-muted-foreground"
          />
          <Badge variant={EFFORT_VARIANT[w.effort]} className="w-14 justify-center">
            {w.effort}
          </Badge>
          <Button asChild variant="outline" size="sm">
            <Link href={`/findings/${w.findingId}`}>Open</Link>
          </Button>
          <QuickWinShareButton
            findingId={w.findingId}
            ruleId={w.ruleId}
            monthlySavings={w.savedPerMo}
            costWithheld={w.costWithheld}
          />
        </div>
      ))}
    </QuickWinsStagger>
  );
}
