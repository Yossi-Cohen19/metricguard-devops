// Plan 4 Phase 2 Task 8.2 — EmptyStateTeams (Teams-specific teaching empty state).
//
// Renders directly above the generic <EmptyState /> on /teams when the
// CODEOWNERS leaderboard has no data. Teaches three things at once:
//   1. Ghost impact cards — a visual preview of what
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
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Activity, ArrowRight, Check, Copy, GitBranch, ShieldCheck, Terminal } from 'lucide-react';

const CODEOWNERS_SAMPLE = `/services/payments/   @payments-team
/services/checkout/   @checkout-team
/infra/observability/ @platform-team
/apps/web/            @web-team
`;

const IMPACT_PREVIEW = [
  { rank: 1, label: 'Tier 1 impact', icon: Activity, accent: 'text-mg-danger', team: '@payments-team' },
  { rank: 2, label: 'Active waste', icon: GitBranch, accent: 'text-mg-warn', team: '@checkout-team' },
  { rank: 3, label: 'Optimized queue', icon: ShieldCheck, accent: 'text-primary', team: '@platform-team' },
] as const;

const CODEOWNERS_LINES = CODEOWNERS_SAMPLE.trimEnd().split('\n').map((line) => {
  const [path, owner] = line.trim().split(/\s+/);
  return { path, owner };
});

export function EmptyStateTeams() {
  const [copied, setCopied] = useState(false);

  async function copySample() {
    await navigator.clipboard.writeText(CODEOWNERS_SAMPLE);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Card className="overflow-hidden border-dashed">
      <CardContent className="space-y-6 py-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Ownership intelligence
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">
              Turn CODEOWNERS into a FinOps accountability board.
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Add ownership once, then every uploaded scan can rank teams by monthly
              waste, top repository, and resolved savings.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild size="sm" className="gap-2">
              <Link href="/settings">
                Get license key
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className="gap-2 border-primary/40 text-primary hover:bg-primary/10"
            >
              <Link href="/preview/teams">
                View public demo
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>

        {/* Ghost impact cards — visual preview of the populated leaderboard */}
        <div
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
          aria-label="Team impact preview"
        >
          {IMPACT_PREVIEW.map((p) => {
            const Icon = p.icon;
            return (
            <div
              key={p.rank}
              data-testid={`ghost-podium-rank-${p.rank}`}
              className="relative overflow-hidden rounded-lg border border-dashed border-border/70 bg-muted/25 p-4 text-center"
            >
              <div aria-hidden="true" className="absolute inset-x-6 -top-8 h-16 rounded-full bg-primary/10 blur-2xl" />
              <Icon aria-hidden="true" className={`relative mx-auto h-6 w-6 ${p.accent}`} />
              <div className="mt-2 text-xs font-mono uppercase tracking-wider text-muted-foreground">
                {p.label} · Rank {p.rank}
              </div>
              <div className="mt-1 font-mono text-sm text-foreground/70">
                {p.team}
              </div>
            </div>
            );
          })}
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
              {CODEOWNERS_LINES.map((line) => (
                <span key={`${line.path}-${line.owner}`} className="block">
                  <span className="text-slate-400">{line.path.padEnd(23, ' ')}</span>
                  <span className="text-emerald-300">{line.owner}</span>
                  {'\n'}
                </span>
              ))}
            </pre>
          </div>
          <p className="text-center text-xs text-muted-foreground">
            Add a CODEOWNERS file at the repo root; teams will be ranked here
            by estimated monthly waste once your next scan uploads.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-border/80 bg-card/60 p-4">
            <div className="flex items-center gap-2">
              <GitBranch aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
              <p className="text-sm font-semibold">Owner routing</p>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Findings inherit team ownership from the nearest CODEOWNERS match,
              so the leaderboard becomes actionable without manual tagging.
            </p>
          </div>
          <div className="rounded-lg border border-border/80 bg-card/60 p-4">
            <div className="flex items-center gap-2">
              <Terminal aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
              <p className="text-sm font-semibold">Scan command</p>
            </div>
            <code className="mt-2 block rounded bg-muted/40 px-3 py-2 font-mono text-xs text-foreground/90">
              metricguard scan . --upload
            </code>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
