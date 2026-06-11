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
import { EyeOff, FileText, LockKeyhole, ShieldCheck, SlidersHorizontal } from 'lucide-react';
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

const anonymizedItems = [
  'Repository names',
  'Owner emails / handles',
  'File paths',
  'Cost values rounded to nearest $100',
  'Label names hashed then numbered',
];

const stableItems = [
  'Severity',
  'Rule ID (e.g. MG-PY-DFA-004)',
  'Fix recommendation text',
];

const protectionStats = [
  { label: 'Dashboard', value: 'Masked reads' },
  { label: 'Exports', value: 'Canva safe' },
  { label: 'Evidence', value: 'Rules intact' },
];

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
    <section id="demo-mode" className="relative overflow-hidden scroll-mt-24 rounded-xl border border-border/80 bg-card/75 shadow-[0_24px_90px_rgba(15,23,42,0.22)] backdrop-blur">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <div className="grid gap-5 border-b border-border/70 p-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight">Demo Mode</h2>
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider",
                    demoMode
                      ? "border-primary/35 bg-primary/10 text-primary"
                      : "border-border bg-muted/40 text-muted-foreground",
                  )}
                >
                  {demoMode ? "Active" : "Standby"}
                </span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Buyer-safe presentation mode for demos, screenshots, and Canva exports.
              </p>
            </div>
          </div>
          {/* Plan 4 Phase 3 Inc 13 Task 13.7 — point users at the canonical
              control surface in the header. The /settings switch below is
              kept so admins can review what's anonymized; the top-right
              toggle is the everyday on/off. */}
          <p
            data-testid="demo-mode-panel-header-toggle-hint"
            className="mt-4 max-w-2xl text-sm text-muted-foreground"
          >
            Demo Mode anonymizes repo names, owner handles, file paths, label names, and rounded
            dollar values. Use the Demo toggle in the top-right header for one-click on/off.
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-background/45 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                Sharing shield
              </p>
              <p className="mt-1 text-lg font-semibold">
                {demoMode ? 'External view protected' : 'Ready for the next demo'}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {isAdmin ? 'Admins can switch it here or in the header.' : 'Ask an admin to change this control.'}
              </p>
            </div>
            <Switch
              checked={demoMode}
              disabled={!isAdmin || isPending}
              onCheckedChange={handleToggle}
              aria-label="Demo Mode"
            />
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {protectionStats.map((stat) => (
              <div key={stat.label} className="rounded-md border border-border/60 bg-card/50 p-2">
                <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{stat.label}</div>
                <div className="mt-1 text-xs font-medium">{stat.value}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="p-6">
        <LayoutGroup>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_72px_minmax(0,1fr)]">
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
                  "relative overflow-hidden rounded-lg border p-4 transition-colors",
                  i === 0 ? "lg:order-1" : "lg:order-3",
                  kind === 'demo'
                    ? "border-primary/35 bg-[hsl(var(--mg-info)/0.08)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_0_40px_rgba(59,130,246,0.08)]"
                    : "border-border/80 bg-background/45",
                )}
              >
                <div
                  data-testid={kind === 'auth' ? 'demo-preview-before' : 'demo-preview-after'}
                  className="relative z-10"
                >
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                      {kind === 'auth' ? (
                        <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      )}
                      {kind === 'auth' ? 'Authenticated view' : 'Demo Mode view'}
                    </div>
                    {demoMode && kind === 'demo' && i === 0 && (
                      <span className="rounded-full border border-[hsl(var(--mg-info)/0.35)] bg-[hsl(var(--mg-info)/0.12)] px-2 py-0.5 text-[10px] text-[hsl(var(--mg-info))]">
                        see what your viewers will see
                      </span>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <PreviewField label="Repository" value={fixture.repository} dimmed={kind === 'demo'} />
                    <PreviewField label="Label" value={fixture.label_name} dimmed={kind === 'demo'} />
                    <PreviewField
                      label="Monthly impact"
                      value={`$${fixture.estimated_monthly_cost.toLocaleString()}/mo`}
                      dimmed={kind === 'demo'}
                    />
                    <PreviewField label="Owner" value={fixture.owner} dimmed={kind === 'demo'} />
                  </div>
                  {kind === 'demo' && (
                    <div aria-hidden="true" className="mt-4 space-y-2">
                      <div className="h-1.5 w-3/4 rounded-full bg-primary/25" />
                      <div className="h-1.5 w-1/2 rounded-full bg-[hsl(var(--mg-info)/0.22)]" />
                      <div className="h-1.5 w-2/3 rounded-full bg-primary/10" />
                    </div>
                  )}
                </div>
              </m.div>
            ))}
            <div className="order-2 hidden items-center justify-center lg:flex">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border/70 bg-background/50 text-primary">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          </div>
        </LayoutGroup>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="rounded-lg border border-border/70 bg-background/35 p-4">
            <div className="flex items-center gap-2">
              <EyeOff className="h-4 w-4 text-primary" aria-hidden="true" />
              <h3 className="font-semibold">What gets anonymized</h3>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {anonymizedItems.map((item) => (
                <span key={item} className="rounded-full border border-primary/20 bg-primary/10 px-2.5 py-1 text-xs text-muted-foreground">
                  {item}
                </span>
              ))}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/35 p-4">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[hsl(var(--mg-warning))]" aria-hidden="true" />
              <h3 className="font-semibold">What does NOT change</h3>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {stableItems.map((item) => (
                <span key={item} className="rounded-full border border-border/70 bg-card/55 px-2.5 py-1 text-xs text-muted-foreground">
                  {item}
                </span>
              ))}
            </div>
          </div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Honored across dashboard reads AND Canva exports.
        </p>
      </div>
    </section>
  );
}

function PreviewField({ label, value, dimmed = false }: { label: string; value: string; dimmed?: boolean }) {
  return (
    <div className="min-w-0 rounded-md border border-border/55 bg-card/40 p-3">
      <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 truncate font-mono text-sm tabular-nums",
          dimmed ? "text-foreground/90" : "text-foreground",
        )}
      >
        {value}
      </div>
    </div>
  );
}
