'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Slider } from '@/components/ui/slider';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { computeMonthlyCost, type RoiInputs } from '@/lib/pricing/roi';
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';
import { cn } from '@/lib/utils';
import { DURATION, EASE } from '@/lib/motion';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import { formatCurrency } from '@/lib/format/currency';

const USD = (n: number) => formatCurrency(n);

export interface RoiCalculatorProps {
  initial?: Partial<RoiInputs>;
}

export function RoiCalculator({ initial }: RoiCalculatorProps = {}) {
  const [repos, setRepos] = useState(initial?.repos ?? 15);
  const [scansPerPR, setScansPerPR] = useState(initial?.scansPerPR ?? 3);
  const [engineers, setEngineers] = useState(initial?.engineers ?? 20);
  const reduced = useReducedMotion();

  // Sync initial prop changes into state (supports rerender-driven test scenarios).
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (initial?.repos !== undefined) setRepos(initial.repos);
    if (initial?.scansPerPR !== undefined) setScansPerPR(initial.scansPerPR);
    if (initial?.engineers !== undefined) setEngineers(initial.engineers);
  }, [initial?.repos, initial?.scansPerPR, initial?.engineers]);

  const result = useMemo(() => computeMonthlyCost({
    repos: Math.max(1, repos),
    scansPerPR: Math.max(1, scansPerPR),
    engineers: Math.max(1, engineers),
  }), [repos, scansPerPR, engineers]);

  // Derive crossed using raw (unclamped) values so that state=0 → payg=0 → not crossed.
  const WORKING_DAYS = 22;
  const rawPayg = repos * scansPerPR * WORKING_DAYS * CREDIT_BASE_PRICE;
  const crossed = rawPayg > ENTERPRISE_MONTHLY_USD;

  // Fire analytics event exactly once per component instance when transitioning into crossed.
  const prevCrossedRef = useRef(crossed);
  const firedRef = useRef(false);
  useEffect(() => {
    const wasNotCrossed = !prevCrossedRef.current;
    prevCrossedRef.current = crossed;
    if (crossed && wasNotCrossed && !firedRef.current) {
      firedRef.current = true;
      emitMarketingEvent('pricing_roi_breakeven_reached', {});
    }
  }, [crossed]);

  // Plan 4 Phase 3 Inc 5 Task 5.11 (GAP 11) — apply the canonical hero glow
  // (.hero-cost-amount--display + .hero-dollar-glow-fire) on the Enterprise
  // break-even dollar so pricing gets its own "one cinematic moment"
  // matching the landing hero treatment. Reduced motion gates the glow off.
  // `useReducedMotion` (already imported above) reads the same media query,
  // works in jsdom without matchMedia polyfill, and stays in sync with the
  // existing motion-budget hook used by the AnimatePresence transitions.
  const heroGlow = crossed && !reduced;

  const onSliderChange = (key: 'repos' | 'scansPerPR' | 'engineers', value: number) => {
    if (key === 'repos') setRepos(value);
    if (key === 'scansPerPR') setScansPerPR(value);
    if (key === 'engineers') setEngineers(value);
    emitMarketingEvent('roi_snapshot_input_change', { input: key, value, surface: 'pricing' });
  };

  return (
    <section id="roi-calculator" aria-labelledby="roi-calc-heading" className="mx-auto w-full max-w-6xl px-4 py-20">
      <h2 id="roi-calc-heading" className="text-balance text-3xl font-bold tracking-tight md:text-4xl">
        Drag your numbers. Watch break-even arrive.
      </h2>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Anchored against Datadog&apos;s published $0.05/custom metric/mo.
        {' '}<a href="/docs#precision" className="underline-offset-4 hover:underline">Methodology</a>.
      </p>
      <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_1fr]">
        <div className="space-y-8">
          {([
            { key: 'repos', label: 'Repos', min: 1, max: 500, value: repos },
            { key: 'scansPerPR', label: 'Scans per PR', min: 1, max: 20, value: scansPerPR },
            { key: 'engineers', label: 'Engineers', min: 1, max: 200, value: engineers },
          ] as const).map((s) => (
            <div key={s.key}>
              <div className="mb-2 flex items-baseline justify-between">
                <label htmlFor={`roi-${s.key}`} className="text-sm font-medium">{s.label}</label>
                <span className="font-mono tabular-nums text-lg">{s.value}</span>
              </div>
              <Slider
                id={`roi-${s.key}`}
                aria-label={s.label}
                min={s.min}
                max={s.max}
                step={1}
                value={[s.value]}
                onValueChange={([v]) => onSliderChange(s.key, v)}
              />
            </div>
          ))}
        </div>
        <div className="grid gap-4">
          <Card>
            <CardHeader><CardTitle>PAYG monthly</CardTitle></CardHeader>
            <CardContent className="font-mono tabular-nums text-4xl">{USD(result.payg)}</CardContent>
          </Card>
          <motion.div
            data-testid="roi-enterprise-card"
            layout
            transition={{ duration: reduced ? 0.00001 : DURATION.slow, ease: EASE.outQuart }}
            className={cn('rounded-xl border bg-card transition-shadow', crossed && 'roi-breakeven-glow')}
          >
            <Card className="border-0 bg-transparent shadow-none">
              <CardHeader><CardTitle>Enterprise monthly</CardTitle></CardHeader>
              <CardContent>
                <div
                  data-testid="roi-break-even"
                  className={cn(
                    'font-mono tabular-nums hero-cost-amount--display',
                    heroGlow && 'hero-dollar-glow-fire',
                  )}
                >
                  {USD(result.enterprise)}
                </div>
                <AnimatePresence>
                  {crossed && (
                    <motion.a
                      key="switch-cta"
                      href="#pricing-cards-heading"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: reduced ? 0.00001 : DURATION.base, ease: EASE.outQuart }}
                      className="mt-3 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
                    >
                      Switch to Enterprise →
                    </motion.a>
                  )}
                </AnimatePresence>
              </CardContent>
            </Card>
          </motion.div>
          <p className="text-sm text-muted-foreground">
            Pays for itself after <strong>{result.vsIncident.paybackScans}</strong> scans vs a single {USD(47_000)} incident.
            <span className="ml-1 text-xs">(Base ${CREDIT_BASE_PRICE}/scan, Enterprise ${ENTERPRISE_MONTHLY_USD}/mo.)</span>
          </p>
        </div>
      </div>
    </section>
  );
}
