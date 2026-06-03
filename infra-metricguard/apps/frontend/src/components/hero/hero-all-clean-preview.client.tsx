'use client';

import { useState } from 'react';

const SAMPLE_FINDING = {
  codeSnippet: 'tenants.WithLabelValues(req.TenantID).Inc()',
  dangerVar: 'req.TenantID',
  monthlyCost: 998,
} as const;

export function HeroAllCleanPreview() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-md border border-emerald-700/40 bg-emerald-900/20 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-500/60 hover:bg-emerald-900/40"
        aria-expanded={open}
        aria-controls="hero-sample-x-ray-panel"
      >
        {open ? 'Hide sample X-Ray' : 'Preview the X-Ray with sample data'}
      </button>
      {open && (
        <div
          id="hero-sample-x-ray-panel"
          data-testid="hero-sample-x-ray"
          className="mt-4 rounded-xl border border-neutral-800 bg-neutral-950/80 p-4 text-left"
        >
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-neutral-500">
            Sample finding · synthetic
          </p>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[12px] text-neutral-100">
            {SAMPLE_FINDING.codeSnippet}
          </pre>
          <p className="mt-3 text-xs text-neutral-400">
            <span className="font-mono text-amber-400">{SAMPLE_FINDING.dangerVar}</span> is
            unbounded — flows into a metric label and projects to{' '}
            <span className="font-mono tabular-nums text-rose-300">
              ${SAMPLE_FINDING.monthlyCost.toLocaleString()}/mo
            </span>{' '}
            at Datadog list price.
          </p>
        </div>
      )}
    </div>
  );
}
