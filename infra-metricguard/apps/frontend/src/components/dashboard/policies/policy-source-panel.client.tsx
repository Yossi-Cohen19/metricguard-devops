"use client";

import { useState, useMemo } from 'react';
import { ChevronDown, ChevronRight, FileCode } from 'lucide-react';
import { anonymizeYamlPolicy } from '@/lib/demo-mode/anonymize';

interface Props {
  policyBody: string | undefined;
  policyHash: string;
  demoMode: boolean;
}

export function PolicySourcePanel({ policyBody, policyHash, demoMode }: Props) {
  const [open, setOpen] = useState(false);

  const rendered = useMemo(() => {
    if (!policyBody) return undefined;
    return demoMode ? anonymizeYamlPolicy(policyBody) : policyBody;
  }, [policyBody, demoMode]);

  return (
    <section className="rounded-lg border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm"
      >
        {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
        <FileCode aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        <span className="font-medium">Active policy</span>
        <code className="ml-2 font-mono text-xs text-muted-foreground">metricguard-policy.yml</code>
        <code className="ml-auto font-mono text-[10px] text-muted-foreground">hash {policyHash.slice(0, 8)}</code>
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          {rendered ? (
            <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed">
              {rendered}
            </pre>
          ) : (
            <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
              <p>policy_bodies not persisted yet — showing hash only.</p>
              <p className="mt-2 font-mono text-xs">{policyHash}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
