'use client';

import { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

type VersionDropdownProps = {
  current: string;            // e.g. 'v1.0.0' — driven by package.json at build time
  className?: string;
};

/**
 * Spec §7.7 ships disabled with a 'Coming v1.1' message until versioned
 * docs content exists. Wrapped in a real Radix Select in v1.1.
 */
export function VersionDropdown({ current, className }: VersionDropdownProps) {
  const tipId = useId();
  return (
    <span className={cn('relative inline-flex items-center', className)}>
      <button
        type="button"
        disabled
        aria-disabled="true"
        aria-describedby={tipId}
        className="inline-flex h-7 items-center gap-1 rounded-md border border-border/50 bg-background/40 px-2 font-mono text-[11px] text-muted-foreground opacity-70"
        title="Coming v1.1 — versioned docs not yet available"
      >
        <span>{current}</span>
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      <span id={tipId} role="tooltip" className="sr-only">
        Coming v1.1 — versioned docs are not yet available; the page always reflects the latest release.
      </span>
    </span>
  );
}
