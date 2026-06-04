'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Copy } from 'lucide-react';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import type { Audience } from '@/lib/faq/audience';

type Props = { audience: Audience };

function DevContent() {
  const [copied, setCopied] = useState(false);
  const onCopy = useCallback(() => {
    void navigator.clipboard.writeText('pip install metricguard').then(() => {
      setCopied(true);
      emitMarketingEvent('faq_persona_cta_click', { audience: 'developer', target: 'pip_copy' });
      window.setTimeout(() => setCopied(false), 1800);
    });
  }, []);
  return (
    <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
      <Link
        href="/docs"
        onClick={() => emitMarketingEvent('faq_persona_cta_click', { audience: 'developer', target: 'docs' })}
        className="faq-persona-glow-hover inline-flex items-center rounded-md bg-[var(--mg-danger,theme(colors.red.600))] px-5 py-2.5 text-sm font-semibold text-white transition-shadow duration-200"
      >
        Open the docs
      </Link>
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex items-center gap-2 rounded-md border border-border bg-card/30 px-4 py-2 font-mono text-sm text-foreground hover:border-foreground/30"
      >
        <Copy aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        pip install metricguard
        {copied && <span className="text-xs text-[var(--mg-ok)]">copied</span>}
      </button>
    </div>
  );
}

function ManagerContent() {
  return (
    <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
      <Link
        href="/sign-up?plan=enterprise-trial"
        onClick={() => emitMarketingEvent('faq_persona_cta_click', { audience: 'manager', target: 'trial' })}
        className="faq-persona-glow-hover inline-flex items-center rounded-md bg-[var(--mg-danger,theme(colors.red.600))] px-5 py-2.5 text-sm font-semibold text-white transition-shadow duration-200"
      >
        Start 14-day Enterprise trial
      </Link>
      <Link
        href="https://calendly.com/metricguard/roi-walkthrough"
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => emitMarketingEvent('faq_persona_cta_click', { audience: 'manager', target: 'calendly' })}
        className="inline-flex items-center rounded-md border border-border bg-card/30 px-4 py-2 text-sm font-medium text-foreground hover:border-foreground/30"
      >
        Book a 20-min ROI walkthrough
      </Link>
    </div>
  );
}

export function PersonaCtaCard({ audience }: Props) {
  return (
    <section
      data-audience-cta={audience}
      // Inc 3 Task 3.8 — Spec §6.7 cinematic-D chrome: bg-card/40 → /60,
      // added relative + overflow-hidden + top-edge gradient highlight so the
      // persona CTA reads as the FAQ's single cinematic moment instead of a
      // footer afterthought.
      className="relative mt-16 overflow-hidden rounded-2xl border border-border/60 bg-card/60 p-8 before:absolute before:inset-x-8 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-border before:to-transparent"
    >
      {/* Inc 3 Task 3.8: H2 bumped text-xl/md:text-2xl → text-2xl/md:text-3xl
          to anchor the cinematic-D treatment.
          Inc 3 Task 3.9: sharper manager heading copy ("Ready to put a $ on
          your cardinality risk?") replaces the cryptic "Ready to see your
          number?" — managers landing on /faq first need a self-contained
          value prop without /pricing context. */}
      <h2 className="text-2xl font-bold tracking-tight text-foreground md:text-3xl">
        {audience === 'developer'
          ? 'Ready to wire it in?'
          : 'Ready to put a $ on your cardinality risk?'}
      </h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        {audience === 'developer'
          ? 'Open the CLI reference, or try MetricGuard on your own repo in one command.'
          : 'Run the 14-day trial on your own CI, or book a 20-minute walkthrough so we can run the ROI math on your stack.'}
      </p>
      <div className="mt-6">{audience === 'developer' ? <DevContent /> : <ManagerContent />}</div>
    </section>
  );
}
