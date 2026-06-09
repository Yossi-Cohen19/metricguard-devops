'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';

// Compact mini-terminal frame used inside each "Three Steps" card. Prompt
// glyph + command + (optional) clipboard copy. Matches the HeroTerminal
// body's `#0a0e14` so all CLI surfaces on the landing page share one ink.

interface StepCommandProps {
  prompt: string | null;
  command: string;
  copyable?: boolean;
}

export function StepCommand({ prompt, command, copyable = false }: StepCommandProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      toast.success(`Copied — ${command}`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Copy failed — clipboard unavailable');
    }
  }

  return (
    <div
      data-testid="step-command"
      className="relative flex items-center gap-2 rounded-md border border-white/5 bg-[#0a0e14] px-3 py-2 font-mono text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      {prompt !== null && (
        <span aria-hidden="true" className="select-none text-emerald-400/70">
          {prompt}
        </span>
      )}
      <code className="flex-1 truncate text-slate-200">{command}</code>
      {copyable && (
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy "${command}" to clipboard`}
          className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 transition-colors hover:bg-white/[0.04] hover:text-slate-200 focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400/50"
        >
          {copied ? (
            <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          )}
        </button>
      )}
    </div>
  );
}
