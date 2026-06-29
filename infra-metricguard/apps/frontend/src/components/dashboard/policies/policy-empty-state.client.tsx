// Plan 2 Inc 4 Task 4.6 — PolicyEmptyState (client island).
//
// Replaces the previous generic "no scans yet" card on /policies with a
// 12-line annotated starter metricguard-policy.yml, the canonical CLI
// invocation, and a Copy button that writes the YAML body to the system
// clipboard. The Copy button is the only reason this lives on the client —
// navigator.clipboard.writeText is browser-only and useState drives the
// "Copied" affordance.
//
// Plan 4 Phase 3 Task 9.5 retires the monochrome <pre> in favor of
// YamlTriColor — a CSS-only tokenizer (~120 LOC, zero deps) that gives
// comments / keys / values three distinct colors without pulling shiki.
// Shiki stays opt-in via the PolicySourcePanel where size budget is not a
// concern.
//
// Plan 4 Phase 3 Task 9.6 — fix the mobile Copy-button overlap defect. At
// 375 px the absolute-positioned Copy button was occluding the first line
// of the YAML body. We now split the action: mobile (sm:hidden) renders a
// compact Copy in the CardHeader actions slot; desktop (hidden sm:inline-
// flex) keeps the absolute-positioned button where Bold-Editorial reading
// behavior expects it.

'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { KPI } from '@/components/ui/kpi';
import {
  Check,
  Copy,
  FileCode,
  ShieldCheck,
  Hash,
  CheckCircle2,
  XCircle,
  BadgeDollarSign,
  Radar,
} from 'lucide-react';
import { YamlTriColor } from './yaml-tricolor';

const STARTER_POLICY = `# metricguard-policy.yml — starter
# Gate CI on cardinality + cost rules.
version: 1
fail_on: high              # Fail on high/critical findings
max_cost_per_pr_usd: 100   # Reject PRs whose findings exceed $100/mo waste
max_findings_per_pr: 10

# Per-scope tightening (optional)
scopes:
  - path: services/billing/**
    fail_on: critical
    max_cost_usd: 50
  - team: "@platform-observability"
    fail_on: high
    max_cost_usd: 200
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

      <div className="grid gap-3 lg:grid-cols-3" aria-label="Policy governance cockpit">
        <div className="rounded-lg border border-border bg-card/60 p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold">Policy gate</p>
            <ShieldCheck aria-hidden="true" className="h-4 w-4 text-[hsl(var(--mg-ok))]" />
          </div>
          <p className="mt-2 font-mono text-lg font-semibold tabular-nums">Not armed</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Add a policy file before CI can block high-confidence cost regressions.
          </p>
        </div>
        <div className="rounded-lg border border-border bg-card/60 p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold">Cost budget</p>
            <BadgeDollarSign aria-hidden="true" className="h-4 w-4 text-[hsl(var(--mg-warn))]" />
          </div>
          <p className="mt-2 font-mono text-lg font-semibold tabular-nums">$100/mo</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Reject PRs that introduce avoidable monthly observability waste above budget.
          </p>
        </div>
        <div className="rounded-lg border border-border bg-card/60 p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold">Scope strategy</p>
            <Radar aria-hidden="true" className="h-4 w-4 text-[hsl(var(--mg-info))]" />
          </div>
          <p className="mt-2 font-mono text-lg font-semibold tabular-nums">prod first</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Tighten production paths before expanding gates to lower-risk repositories.
          </p>
        </div>
      </div>

      <Card className="border-dashed">
        {/* Task 9.6 — header takes the mobile Copy button into its actions
            slot via sm:hidden, so the absolute desktop button is hidden on
            small screens (where it occluded the first YAML line). */}
        <CardHeader className="flex flex-row items-start justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <FileCode aria-hidden="true" className="h-4 w-4" />
            Arm the policy gate
          </CardTitle>
          <Button
            data-testid="copy-policy-mobile"
            size="sm"
            variant="outline"
            className="sm:hidden"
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
                Copy
              </>
            )}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Add <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">metricguard-policy.yml</code> to convert scan evidence into a CI gate:
          </p>
          <pre className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 font-mono text-xs">{INSTALL_CMD}</pre>
          <div className="relative">
            {/* Task 9.6 — desktop button only (sm:inline-flex). Hidden below
                640 px so the YAML <pre>'s first line "# metricguard-policy.yml
                — starter" renders unoccluded on mobile. */}
            <Button
              data-testid="copy-policy-desktop"
              size="sm"
              variant="outline"
              className="hidden sm:inline-flex sm:absolute sm:right-2 sm:top-2 sm:z-10"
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
            {/*
              Task 9.5 — YAML rendered via the CSS-only tri-color tokenizer.
              We forward `data-testid="policy-starter-yaml"` so the existing
              vitest assertions (tests/unit/policy-empty-state*.test.tsx)
              that query that id continue to resolve the rendered block.
              YamlTriColor exposes its own `yaml-tricolor` data-testid path
              via the default in the component (Task 9.6's Playwright spec
              keys on that one).
            */}
            <YamlTriColor
              source={STARTER_POLICY}
              data-testid="policy-starter-yaml"
              className="max-h-80 overflow-auto rounded-md border bg-card p-4 font-mono text-xs leading-relaxed"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
