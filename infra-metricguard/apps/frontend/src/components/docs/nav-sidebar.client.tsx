'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DocsSection } from '@/app/(public)/docs/_data/section-manifest';

const STORAGE_KEY = 'mg-docs-nav-collapsed';
const GROUP_ORDER: DocsSection['group'][] = ['Getting Started', 'Reference', 'Integration', 'Operations'];

type NavSidebarProps = {
  sections: DocsSection[];
  className?: string;
};

export function NavSidebar({ sections, className }: NavSidebarProps) {
  const grouped = useMemo(() => {
    const map = new Map<DocsSection['group'], DocsSection[]>();
    for (const g of GROUP_ORDER) map.set(g, []);
    for (const s of sections) map.get(s.group)!.push(s);
    return map;
  }, [sections]);

  // SSR-safe: start with everything expanded, then hydrate from localStorage.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setCollapsed(new Set(JSON.parse(raw) as string[]));
    } catch {
      /* localStorage unavailable — keep default expanded */
    }
  }, []);

  function toggle(group: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(next)));
      } catch {
        /* swallow */
      }
      return next;
    });
  }

  return (
    <aside
      className={cn('hidden lg:block', className)}
      aria-label="Documentation sections"
    >
      <nav className="sticky top-24 max-h-[calc(100vh-6rem)] overflow-y-auto pr-3">
        {GROUP_ORDER.map((group) => {
          const items = grouped.get(group) ?? [];
          const isOpen = !collapsed.has(group);
          return (
            <div key={group} className="mb-4">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggle(group)}
                className="mb-1 flex w-full items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80 hover:text-foreground"
              >
                <ChevronRight
                  className={cn('h-3 w-3 transition-transform', isOpen && 'rotate-90')}
                  aria-hidden="true"
                />
                {group}
              </button>
              {isOpen && (
                <ul className="space-y-0.5 border-l border-border/40 pl-3">
                  {items.map((s) => (
                    <li key={s.id}>
                      <Link
                        href={`/docs#${s.id}`}
                        className="block rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground hover:bg-muted/40"
                      >
                        {s.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
