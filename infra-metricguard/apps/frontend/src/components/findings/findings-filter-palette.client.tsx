"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Command } from "cmdk";
import { Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FindingSummary } from "@/lib/api";
import { FILTER_AXES, type ActiveFilters } from "@/lib/findings/filter-axes";
import {
  classifierSignalKey,
  classifierSignalLabel,
  classifierSignalSortRank,
} from "@/lib/findings/trace-labels";

/** Distinct non-empty values for an axis derived from the in-memory dataset. */
function valuesFor(data: FindingSummary[], key: keyof ActiveFilters): string[] {
  const set = new Set<string>();
  for (const f of data) {
    let v: string | undefined;
    switch (key) {
      case 'severity':   v = f.severity; break;
      case 'classification': v = classifierSignalKey(f.classification); break;
      case 'repository': v = f.repository; break;
      case 'owner':      v = f.owner; break;
      case 'fix_effort': v = f.fix_effort; break;
      case 'status':     v = f.status; break;
      case 'archetype':  v = f.cardinality_archetype; break;
    }
    if (v) set.add(v);
  }
  const values = [...set];
  if (key === 'classification') {
    return values.sort((a, b) => classifierSignalSortRank(a) - classifierSignalSortRank(b));
  }
  return values.sort();
}

function displayValue(key: keyof ActiveFilters, value: string): string {
  if (key === 'classification') return classifierSignalLabel(value);
  return value;
}

export function FindingsFilterPalette({
  data,
  filters,
  onToggle,
}: {
  data: FindingSummary[];
  filters: ActiveFilters;
  onToggle: (axis: keyof ActiveFilters, value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeAxis, setActiveAxis] = useState<keyof ActiveFilters | null>(null);

  // ⌘K / Ctrl-K opens, Esc closes. rank=58: also capture the element
  // that had focus before open so we can restore it on close (a11y:
  // user shouldn't lose their place when the palette dismisses).
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
        setActiveAxis(null);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Restore focus on close to where it was on open (rank=58 a11y).
  useEffect(() => {
    if (open) {
      lastFocusedRef.current = (document.activeElement as HTMLElement) ?? null;
    } else {
      lastFocusedRef.current?.focus?.();
    }
  }, [open]);

  const values = useMemo(
    () => (activeAxis && activeAxis !== 'has_ssa' ? valuesFor(data, activeAxis) : []),
    [data, activeAxis],
  );

  const close = useCallback(() => { setOpen(false); setActiveAxis(null); }, []);

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Filter className="mr-1.5 h-3.5 w-3.5" />
        Filter
        <kbd className="ml-2 hidden rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground md:inline">⌘K</kbd>
      </Button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Filter findings"
          className="fixed inset-0 z-50 flex items-start justify-center bg-background/60 backdrop-blur-sm pt-24"
          onClick={close}
        >
          <div
            className="w-[480px] max-w-[90vw] overflow-hidden rounded-md border border-border bg-popover shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <Command>
              <Command.Input
                autoFocus
                placeholder={activeAxis ? `Search ${activeAxis}…` : 'Pick an axis…'}
                className="w-full border-0 border-b border-border bg-transparent px-3 py-2 text-sm outline-none"
              />
              <Command.List className="max-h-72 overflow-y-auto p-2">
                <Command.Empty className="px-3 py-6 text-center text-xs text-muted-foreground">
                  No matches
                </Command.Empty>
                {!activeAxis && FILTER_AXES.map((a) => (
                  <Command.Item
                    key={a.key}
                    onSelect={() => {
                      if (a.boolean) { onToggle(a.key, null); close(); return; }
                      setActiveAxis(a.key);
                    }}
                    className="flex cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-sm aria-selected:bg-accent"
                  >
                    {a.label}
                    {a.boolean && <span className="text-[10px] text-muted-foreground">toggle</span>}
                  </Command.Item>
                ))}
                {activeAxis && values.map((v) => (
                  <Command.Item
                    key={v}
                    onSelect={() => { onToggle(activeAxis, v); close(); }}
                    className="flex cursor-pointer items-center justify-between rounded-sm px-2 py-1.5 text-sm aria-selected:bg-accent"
                  >
                    {displayValue(activeAxis, v)}
                  </Command.Item>
                ))}
              </Command.List>
            </Command>
          </div>
        </div>
      )}
    </>
  );
}
