'use client';

// Hero install snippet — `pip install metricguard` with one-click copy.
// Same clipboard + sonner-toast pattern as CIInstallSnippets / LicenseKeyManager;
// reused here so the landing hero CTA stays consistent with the dashboard's
// copy affordances.

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';

const COMMAND = 'pip install metricguard';

export function CopyableInstall() {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(COMMAND);
      setCopied(true);
      toast.success('Copied — pip install metricguard');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Copy failed — clipboard unavailable');
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label="Copy install command to clipboard"
      data-testid="hero-copyable-install"
      className="inline-flex items-center gap-2 rounded-md border border-border/60 bg-card/60 px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:border-[var(--mg-info)]/40 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mg-info)]/50"
    >
      <code className="select-none">{COMMAND}</code>
      {copied ? (
        <Check aria-hidden="true" className="h-3.5 w-3.5 text-[var(--mg-ok,#22c55e)]" />
      ) : (
        <Copy aria-hidden="true" className="h-3.5 w-3.5" />
      )}
    </button>
  );
}
