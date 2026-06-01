"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type VendorTabSpec = {
  id: string;
  label: string;
  panel: React.ReactNode;
};

type Props = {
  sectionId: string;
  tabs: VendorTabSpec[];
  className?: string;
};

export function VendorTabs({ sectionId, tabs, className }: Props) {
  const reactId = useId();
  const tabBaseId = `${sectionId}-${reactId}`;
  const [active, setActive] = useState<string>(() => tabs[0]?.id ?? "");
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Deep-link: read hash on mount + listen for hashchange (back/forward nav).
  useEffect(() => {
    const readHash = () => {
      const h = window.location.hash.slice(1);
      const [section, tab] = h.split("/");
      if (section === sectionId && tab && tabs.some(t => t.id === tab)) {
        setActive(tab);
      }
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, [sectionId, tabs]);

  const select = useCallback((id: string, opts?: { focus?: boolean }) => {
    setActive(id);
    // History entry kept clean — use replace so back-nav doesn't bounce tabs.
    history.replaceState(null, "", `#${sectionId}/${id}`);
    if (opts?.focus) tabRefs.current[id]?.focus();
  }, [sectionId]);

  const onKey = useCallback((e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = tabs[(idx + 1) % tabs.length];
      select(next.id, { focus: true });
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prev = tabs[(idx - 1 + tabs.length) % tabs.length];
      select(prev.id, { focus: true });
    } else if (e.key === "Home") {
      e.preventDefault();
      select(tabs[0].id, { focus: true });
    } else if (e.key === "End") {
      e.preventDefault();
      select(tabs[tabs.length - 1].id, { focus: true });
    }
  }, [tabs, select]);

  const activePanel = tabs.find(t => t.id === active);

  return (
    <div className={cn("rounded-xl border border-border/50 bg-card/30", className)}>
      <div role="tablist" aria-label={`${sectionId} options`} className="flex flex-wrap gap-1 border-b border-border/40 px-2 pt-2">
        {tabs.map((t, i) => {
          const tabId = `${tabBaseId}-tab-${t.id}`;
          const selected = t.id === active;
          return (
            <button
              key={t.id}
              id={tabId}
              ref={(el) => { tabRefs.current[t.id] = el; }}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`${tabBaseId}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(t.id)}
              onKeyDown={(e) => onKey(e, i)}
              className={cn(
                "rounded-t-md px-3 py-2 text-sm font-medium transition-colors",
                selected ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${tabBaseId}-panel`}
        aria-labelledby={activePanel ? `${tabBaseId}-tab-${activePanel.id}` : undefined}
        className="px-5 py-4"
      >
        {activePanel?.panel}
      </div>
    </div>
  );
}
