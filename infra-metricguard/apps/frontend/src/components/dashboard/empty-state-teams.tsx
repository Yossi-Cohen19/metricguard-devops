// Plan 4 Phase 2 Task 8.2 — EmptyStateTeams (Teams-specific teaching empty state).
//
// Renders directly above the generic <EmptyState /> on /teams when the
// CODEOWNERS leaderboard has no data. Teaches three things at once:
//   1. Ghost podium cards (Gold/Silver/Bronze) — a visual preview of what
//      the populated leaderboard will look like, so the empty branch is not
//      a content vacuum.
//   2. A 4-line CODEOWNERS sample — the exact format the scanner consumes,
//      copy-pasteable from the page.
//   3. A Copy button — clipboard write of the CODEOWNERS sample, with a
//      "Copied" affordance.
//
// File naming: per the plan body this lives at `empty-state-teams.tsx`
// (no `.client.tsx` suffix) even though it carries `'use client'` because
// of clipboard + useState. This is a deliberate naming deviation from the
// project-wide `.client.tsx` convention to honour the plan body string —
// see the Task 8.2 hard rules in the implementer handover.

'use client';

import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Check, Copy, Trophy } from 'lucide-react';

const CODEOWNERS_SAMPLE = `/services/payments/   @payments-team
/services/checkout/   @checkout-team
/infra/observability/ @platform-team
/apps/web/            @web-team
`;

const PODIUM = [
  { rank: 1, label: 'Gold', medal: 'text-yellow-500', team: '@payments-team' },
  { rank: 2, label: 'Silver', medal: 'text-slate-400', team: '@checkout-team' },
  { rank: 3, label: 'Bronze', medal: 'text-amber-700', team: '@platform-team' },
] as const;

export function EmptyStateTeams() {
  const [copied, setCopied] = useState(false);

  async function copySample() {
    await navigator.clipboard.writeText(CODEOWNERS_SAMPLE);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Card className="border-dashed">
      <CardContent className="space-y-6 py-8">
        {/* Ghost podium — visual preview of the populated leaderboard */}
        <div
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
          aria-label="Ghost podium preview"
        >
          {PODIUM.map((p) => (
            <div
              key={p.rank}
              data-testid={`ghost-podium-rank-${p.rank}`}
              className="rounded-lg border border-dashed bg-muted/30 p-4 text-center opacity-70"
            >
              <Trophy
                aria-hidden="true"
                className={`mx-auto h-6 w-6 ${p.medal}`}
              />
              <div className="mt-2 text-xs font-mono uppercase tracking-wider text-muted-foreground">
                {p.label} · Rank {p.rank}
              </div>
              <div className="mt-1 font-mono text-sm text-foreground/70">
                {p.team}
              </div>
            </div>
          ))}
        </div>

        {/* CODEOWNERS sample + Copy */}
        <div className="space-y-2">
          <div className="relative">
            <Button
              size="sm"
              variant="outline"
              className="absolute right-2 top-2 z-10"
              onClick={copySample}
              aria-label="Copy CODEOWNERS sample"
            >
              {copied ? (
                <>
                  <Check aria-hidden="true" className="mr-1 h-3 w-3" />
                  Copied
                </>
              ) : (
                <>
                  <Copy aria-hidden="true" className="mr-1 h-3 w-3" />
                  Copy CODEOWNERS sample
                </>
              )}
            </Button>
            <pre
              data-testid="codeowners-sample"
              className="overflow-x-auto whitespace-pre break-normal rounded-md border bg-muted/40 p-4 font-mono text-xs leading-relaxed text-foreground/90"
            >
              {CODEOWNERS_SAMPLE}
            </pre>
          </div>
          <p className="text-center text-xs text-muted-foreground">
            Add a CODEOWNERS file at the repo root; teams will be ranked here
            by estimated monthly waste once your next scan uploads.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
