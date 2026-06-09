'use client';

import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

// 2026-06-09 — small hover/focus receipt for key factual numbers on the
// landing page (rules count, platform breadth, precision %, dollar
// estimates). Subtle dotted-underline trigger style so users know it's
// interactive without being noisy. Keyboard-focusable; respects the
// public-layout TooltipProvider delay.

export interface ReceiptsTooltipProps {
  /** The visible inline text (number / phrase) that triggers the tooltip. */
  children: ReactNode;
  /** Plain-text receipt rendered inside the tooltip. */
  content: string;
}

export function ReceiptsTooltip({ children, content }: ReceiptsTooltipProps) {
  // Self-contained TooltipProvider so the component renders in unit tests
  // without requiring callers to wrap their own provider, AND so the
  // (public)-layout-level provider's delayDuration still nests cleanly.
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className="cursor-help underline decoration-dotted decoration-emerald-400/40 underline-offset-4 transition-colors hover:decoration-emerald-400/70 focus:outline-none focus-visible:decoration-emerald-400"
          >
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          className="max-w-xs border-white/10 bg-[#0a0e14]/95 text-xs leading-relaxed text-slate-200 shadow-2xl backdrop-blur-sm"
        >
          {content}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
