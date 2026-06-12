'use client';

import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { emitMarketingEvent } from '@/lib/marketing/analytics';

const PLACEHOLDERS = [
  'Search docs, flags, env vars… try "--diff"',
  'Search docs, flags, env vars… try "MG_LICENSE_KEY"',
  'Search docs, flags, env vars… try "github actions"',
];
const ROTATE_MS = 4000;

type DocsSearchInputProps = {
  onOpen: () => void;
};

export function DocsSearchInput({ onOpen }: DocsSearchInputProps) {
  const [phIdx, setPhIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  function onActivate() {
    emitMarketingEvent('docs_search_cmdk_open', { trigger: 'hero' });
    onOpen();
  }

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const id = window.setInterval(() => {
      setPhIdx((i) => (i + 1) % PLACEHOLDERS.length);
    }, ROTATE_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/') return;
      const a = document.activeElement as HTMLElement | null;
      const tag = a?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (a && a.isContentEditable)) return;
      e.preventDefault();
      onActivate();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onOpen]);

  return (
    <div className="relative w-full max-w-[720px]">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="search"
        role="searchbox"
        aria-label="Search docs"
        readOnly
        onFocus={onActivate}
        onClick={onActivate}
        placeholder={PLACEHOLDERS[phIdx]}
        className="h-11 w-full rounded-lg border border-border/60 bg-background/60 pl-9 pr-24 text-sm text-foreground placeholder:text-muted-foreground/80 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary motion-reduce:transition-none"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 inline-flex -translate-y-1/2 items-center gap-1.5"
      >
        <kbd className="inline-flex h-5 items-center rounded border border-border/60 bg-muted/40 px-1.5 font-mono text-[11px] text-muted-foreground">
          /
        </kbd>
        <kbd className="inline-flex h-5 items-center rounded border border-primary/30 bg-primary/10 px-1.5 font-mono text-[11px] text-primary shadow-[0_0_18px_hsl(var(--primary)/0.12)]">
          ⌘K
        </kbd>
      </span>
    </div>
  );
}
