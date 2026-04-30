"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export type TocEntry = {
  id: string;
  label: string;
};

type TocSidebarProps = {
  entries: TocEntry[];
};

export function TocSidebar({ entries }: TocSidebarProps) {
  const [activeId, setActiveId] = useState<string>(entries[0]?.id ?? "");

  useEffect(() => {
    if (entries.length === 0) return;

    const observer = new IntersectionObserver(
      (observed) => {
        const visible = observed
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-30% 0px -60% 0px", threshold: 0 },
    );

    for (const entry of entries) {
      const el = document.getElementById(entry.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [entries]);

  return (
    <aside className="hidden lg:block">
      <nav className="sticky top-24 space-y-1 border-l border-border/50 pl-4 text-sm">
        <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/70">
          On this page
        </p>
        {entries.map((entry) => (
          <a
            key={entry.id}
            href={`#${entry.id}`}
            className={cn(
              "block rounded-md px-2 py-1 text-muted-foreground transition-colors hover:text-foreground",
              activeId === entry.id && "bg-primary/10 font-medium text-primary",
            )}
          >
            {entry.label}
          </a>
        ))}
      </nav>
    </aside>
  );
}
