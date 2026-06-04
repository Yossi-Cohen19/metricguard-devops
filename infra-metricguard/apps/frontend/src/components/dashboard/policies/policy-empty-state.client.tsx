// Plan 2 Inc 4 Task 4.6 — PolicyEmptyState (client island).
//
// Replaces the previous generic "no scans yet" card on /policies with a
// 12-line annotated starter metricguard-policy.yml, the canonical CLI
// invocation, and a Copy button that writes the YAML body to the system
// clipboard. The Copy button is the only reason this lives on the client —
// navigator.clipboard.writeText is browser-only and useState drives the
// "Copied" affordance.
//
// We deliberately render the YAML inside a plain <pre> instead of routing
// through shiki. Plan 2 Inc 4's size-limit budget for /policies is +3 KB
// total; importing shiki on the cold empty-state path would blow the
// budget on a route the user hasn't asked for source highlighting on.
// Shiki is reserved for the opted-in PolicySourcePanel (Task 4.7), where
// the user has explicitly clicked through to view policy YAML.

'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { KPI } from '@/components/ui/kpi';
import { Check, Copy, FileCode, ShieldCheck, Hash, CheckCircle2, XCircle } from 'lucide-react';

const STARTER_POLICY = `# metricguard-policy.yml — starter
# Gate CI on cardinality + cost rules.
fail_on:
  critical: 0          # Block PRs that introduce any CRITICAL finding
  high: 5              # Allow up to 5 HIGH findings
max_cost_per_pr_usd: 100   # Reject PRs whose findings exceed $100/mo waste

# Per-scope tightening (optional)
scope: prod
fail_on:
  critical: 0
  high: 0
  medium: 3
`;

const INSTALL_CMD = 'metricguard scan . --policy ./metricguard-policy.yml --upload';

export function PolicyEmptyState() {
  const [copied, setCopied] = useState(false);

  async function copyPolicy() {
    await navigator.clipboard.writeText(STARTER_POLICY);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="space-y-6">
      {/*
        Plan 4 Phase 3 C-7 / Task 9.4 — placeholder KPI quad.
        Spec 2 §6.1 lists the KPI quad as Kept; the pre-fix empty state
        suppressed it entirely so /policies looked ~40% lighter than the
        other dashboard surfaces before the first scan landed. Zero values
        + an "Awaiting first scan" subtitle make the page feel intentional,
        not bare, without claiming data that doesn't exist.
      */}
      <div
        data-testid="policy-empty-kpi-quad"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <KPI title="Pass Rate" value="0%" icon={ShieldCheck} subtext="Awaiting first scan" />
        <KPI title="Total Evaluations" value={0} icon={Hash} subtext="Awaiting first scan" />
        <KPI title="Passed" value={0} icon={CheckCircle2} subtext="Awaiting first scan" />
        <KPI title="Failed" value={0} icon={XCircle} subtext="Awaiting first scan" />
      </div>

      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileCode aria-hidden="true" className="h-4 w-4" />
            Define your first policy
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Start with this 12-line policy. Drop it at the root of your repo, then run:
          </p>
          <pre className="rounded-md bg-muted p-3 font-mono text-xs">{INSTALL_CMD}</pre>
          <div className="relative">
            <Button
              size="sm"
              variant="outline"
              className="absolute right-2 top-2 z-10"
              onClick={copyPolicy}
            >
              {copied ? (
                <>
                  <Check aria-hidden="true" className="mr-1 h-3 w-3" />
                  Copied
                </>
              ) : (
                <>
                  <Copy aria-hidden="true" className="mr-1 h-3 w-3" />
                  Copy starter policy
                </>
              )}
            </Button>
            <pre
              data-testid="policy-starter-yaml"
              className="max-h-80 overflow-auto rounded-md border bg-card p-4 font-mono text-xs leading-relaxed"
            >
              {STARTER_POLICY}
            </pre>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
