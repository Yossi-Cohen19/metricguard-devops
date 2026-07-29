"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { TroubleshootItem, TroubleshootLayer } from "@/app/(public)/docs/_data/troubleshoot";
import { cn } from "@/lib/utils";

type Props = { items: TroubleshootItem[] };

const LAYER_STYLES: Record<TroubleshootLayer, string> = {
  install: "border-sky-500/40 text-sky-300",
  ssa: "border-violet-500/40 text-violet-300",
  output: "border-emerald-500/40 text-emerald-300",
  license: "border-amber-500/40 text-amber-300",
  billing: "border-rose-500/40 text-rose-300",
};

export function TroubleshootAccordion({ items }: Props) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim().toLowerCase()), 120);
    return () => window.clearTimeout(t);
  }, [query]);

  const filtered = useMemo(() => {
    if (!debounced) return items;
    return items.filter((i) =>
      i.title.toLowerCase().includes(debounced) ||
      i.body.toLowerCase().includes(debounced) ||
      i.layer.includes(debounced)
    );
  }, [items, debounced]);

  return (
    <div className="space-y-4">
      <label className="relative block">
        <span className="sr-only">Search troubleshooting</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search troubleshooting (try 'jwt', 'ssa', 'ci')"
          className="w-full rounded-lg border border-border/60 bg-background/60 py-2 pl-9 pr-3 text-sm"
        />
      </label>
      <div className="divide-y divide-border/40 rounded-lg border border-border/50">
        {filtered.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">No matches for &ldquo;{query}&rdquo;.</p>
        ) : (
          filtered.map((i) => (
            <details key={i.id} className="group">
              <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm font-medium hover:bg-muted/30">
                <span className="flex items-center gap-2">
                  <span className={cn("rounded-full border px-1.5 py-0 text-[10px] uppercase tracking-wider", LAYER_STYLES[i.layer])}>
                    {i.layer}
                  </span>
                  {i.title}
                </span>
                <span aria-hidden className="text-muted-foreground group-open:rotate-90 transition-transform">›</span>
              </summary>
              <p className="px-4 pb-4 pt-1 text-sm leading-relaxed text-muted-foreground">{i.body}</p>
            </details>
          ))
        )}
      </div>
    </div>
  );
}
