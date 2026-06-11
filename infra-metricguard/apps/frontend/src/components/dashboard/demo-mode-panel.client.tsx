'use client';

// Spec 2 §8.2(a) — DemoModePanel.
// Live before/after preview powered by the SAME pure anonymizer the rest of
// the dashboard + Canva exports use. Module-scope BEFORE/AFTER constants keep
// the test assertions deterministic AND mean every page render exercises
// anonymize() as a smoke test.
//
// NOTE: the canonical anonymizer is `createAnonymizer()` (factory) — its
// scrub() takes an `AnonymizableFinding` shape (repo/file/line/identifier/
// costPerMonth/ruleId), not the preview-fixture shape. We adapt the fixture
// into that contract once, then map the result back onto a fixture-shaped
// object for rendering.

import { useState, useTransition } from 'react';
import { LayoutGroup, m } from 'motion/react';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { PREVIEW_FIXTURE_FINDING, type PreviewFixtureFinding } from '@/lib/demo-mode/preview-fixture';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';
import { DURATION, EASE } from '@/lib/motion';
import { cn } from '@/lib/utils';

interface Props {
  initialDemoMode: boolean;
  isAdmin: boolean;
}

const BEFORE: PreviewFixtureFinding = PREVIEW_FIXTURE_FINDING;

function buildAfter(before: PreviewFixtureFinding): PreviewFixtureFinding {
  const anon = createAnonymizer();
  const scrubbed = anon.scrub({
    repo: before.repository,
    file: before.file_path,
    line: before.start_line,
    identifier: before.owner,
    costPerMonth: before.estimated_monthly_cost,
    ruleId: before.rule_id,
  });
  const anonymizedLabel = anon.scrubIdentifier(before.label_name);
  // Round cost to nearest $100 per spec ("Cost values rounded").
  const roundedCost = Math.round(before.estimated_monthly_cost / 100) * 100;
  return {
    repository: scrubbed.repo,
    label_name: anonymizedLabel,
    estimated_monthly_cost: roundedCost,
    owner: scrubbed.identifier,
    severity: before.severity,
    rule_id: scrubbed.ruleId,
    file_path: scrubbed.file,
    start_line: before.start_line,
  };
}

const AFTER: PreviewFixtureFinding = buildAfter(BEFORE);

export function DemoModePanel({ initialDemoMode, isAdmin }: Props) {
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const [isPending, startTransition] = useTransition();

  function handleToggle(next: boolean) {
    startTransition(async () => {
      const prev = demoMode;
      setDemoMode(next);
      const res = await fetch('/api/proxy/org-metadata', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demo_mode: next }),
      });
      if (!res.ok) {
        setDemoMode(prev);
        toast.error('Could not save Demo Mode — please retry.');
      } else {
        toast.success(next ? 'Demo Mode ON' : 'Demo Mode OFF');
      }
    });
  }

  return (
    <section id="demo-mode" className="relative overflow-hidden scroll-mt-24 rounded-xl border border-border/80 bg-card/70 p-6 shadow-[0_18px_80px_rgba(15,23,42,0.18)] backdrop-blur">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">Demo Mode</h2>
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider",
                demoMode
                  ? "border-primary/30 bg-primary/10 text-primary"
                  : "border-border bg-muted/40 text-muted-foreground",
              )}
            >
              {demoMode ? "Active" : "Standby"}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Anonymize repo names, owner handles, file paths, label names, and round $-values for
            the entire dashboard AND every Canva export.
          </p>
          {/* Plan 4 Phase 3 Inc 13 Task 13.7 — point users at the canonical
              control surface in the header. The /settings switch below is
              kept so admins can review what's anonymized; the top-right
              toggle is the everyday on/off. */}
          <p
            data-testid="demo-mode-panel-header-toggle-hint"
            className="mt-2 text-xs text-muted-foreground"
          >
            → Use the Demo toggle in the top-right header for one-click on/off.
          </p>
        </div>
        <Switch
          checked={demoMode}
          disabled={!isAdmin || isPending}
          onCheckedChange={handleToggle}
          aria-label="Demo Mode"
        />
      </div>

      <LayoutGroup>
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* When ON, swap which pane is on the left so toggling fires a
              real motion@12.40 shared-layout transition (spec §8.2(a)). */}
          {(demoMode
            ? ([['demo', AFTER], ['auth', BEFORE]] as const)
            : ([['auth', BEFORE], ['demo', AFTER]] as const)
          ).map(([kind, fixture], i) => (
            <m.div
              key={kind}
              layout
              layoutId={`demo-preview-fixture-${kind}`}
              data-layout-id={`demo-preview-fixture-${kind}`}
              data-testid={i === 0 ? 'demo-preview-left' : 'demo-preview-right'}
              transition={{ duration: DURATION.base, ease: EASE.outQuart }}
              className={cn(
                "relative overflow-hidden rounded-lg border p-4 font-mono text-xs tabular-nums transition-colors",
                kind === 'demo'
                  ? "border-primary/25 bg-primary/5"
                  : "border-border bg-background/45",
              )}
            >
              <div className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground">
                {kind === 'auth' ? 'Authenticated view' : 'Demo Mode view'}
                {demoMode && kind === 'demo' && i === 0 && (
                  <span className="rounded bg-[hsl(var(--mg-info)/0.15)] px-1.5 py-0.5 text-[hsl(var(--mg-info))] normal-case tracking-normal">
                    see what your viewers will see
                  </span>
                )}
              </div>
              <div>{fixture.repository}</div>
              <div>label: {fixture.label_name}</div>
              <div>${fixture.estimated_monthly_cost.toLocaleString()}/mo</div>
              <div>owner: {fixture.owner}</div>
              {kind === 'demo' && (
                <div aria-hidden="true" className="mt-3 space-y-1.5">
                  <div className="h-1.5 w-3/4 rounded-full bg-primary/20" />
                  <div className="h-1.5 w-1/2 rounded-full bg-primary/15" />
                  <div className="h-1.5 w-2/3 rounded-full bg-primary/10" />
                </div>
              )}
            </m.div>
          ))}
        </div>
      </LayoutGroup>

      <div className="mt-6 grid grid-cols-1 gap-6 text-sm md:grid-cols-2">
        <div>
          <h3 className="font-semibold">What gets anonymized</h3>
          <ul className="mt-2 list-disc pl-5 text-muted-foreground">
            <li>Repository names</li>
            <li>Owner emails / handles</li>
            <li>File paths</li>
            <li>Cost values (rounded to nearest $100)</li>
            <li>Label names (hashed then numbered)</li>
          </ul>
        </div>
        <div>
          <h3 className="font-semibold">What does NOT change</h3>
          <ul className="mt-2 list-disc pl-5 text-muted-foreground">
            <li>Severity</li>
            <li>Rule ID (e.g. MG-PY-DFA-004)</li>
            <li>Fix recommendation text</li>
          </ul>
        </div>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        Honored across dashboard reads AND Canva exports.
      </p>
    </section>
  );
}
