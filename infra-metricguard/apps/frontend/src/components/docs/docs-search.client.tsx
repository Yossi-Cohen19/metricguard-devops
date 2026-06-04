'use client';

import { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import Fuse from 'fuse.js';
import { Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import { DOCS_SEARCH_INDEX, type DocsIndexEntry } from './docs-search-index';

const POPULAR_QUERIES = [
  '--diff', '--baseline', '--fail-on', 'MG_LICENSE_KEY',
  'github actions', 'sarif', 'CODEOWNERS', 'MG-PY',
];

const KIND_LABEL: Record<DocsIndexEntry['kind'], string> = {
  section: 'Sections',
  flag:    'Flags',
  env:     'Env Vars',
  rule:    'Rule Prefixes',
};

// Plan 4 Phase 3 Inc 5 Task 5.13 (GAP 13) — Linear-style leading icon per
// result row, keyed off the canonical kind. Aria-hidden because the kind
// label is already announced via the per-group heading + the row's
// aria-label.
const KIND_ICON: Record<DocsIndexEntry['kind'], string> = {
  section: '◈',
  flag:    '⚑',
  env:     '$',
  rule:    '◆',
};

type DocsSearchProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResultSelect: (entry: DocsIndexEntry) => void;
};

export function DocsSearch({ open, onOpenChange, onResultSelect }: DocsSearchProps) {
  const [q, setQ] = useState('');

  // Cmd+K global toggle.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        emitMarketingEvent('docs_search_cmdk_open', { trigger: 'shortcut' });
        onOpenChange(!open);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  const fuse = useMemo(
    () => new Fuse(DOCS_SEARCH_INDEX, {
      keys: [
        { name: 'label',       weight: 0.55 },
        { name: 'description', weight: 0.25 },
        { name: 'keywords',    weight: 0.20 },
      ],
      threshold: 0.32,
      ignoreLocation: true,
      includeScore: false,
      minMatchCharLength: 1,
    }),
    [],
  );

  // Group results by (group), preserving spec ordering (Sections, Flags, Env, Rules within each kind bucket).
  const grouped = useMemo<Array<{ heading: string; kind: DocsIndexEntry['kind']; items: DocsIndexEntry[] }>>(() => {
    const hits = q.trim() === '' ? DOCS_SEARCH_INDEX.slice(0, 20) : fuse.search(q, { limit: 30 }).map((r) => r.item);
    const byKind = new Map<DocsIndexEntry['kind'], Map<string, DocsIndexEntry[]>>();
    for (const item of hits) {
      if (!byKind.has(item.kind)) byKind.set(item.kind, new Map());
      const inner = byKind.get(item.kind)!;
      if (!inner.has(item.group)) inner.set(item.group, []);
      inner.get(item.group)!.push(item);
    }
    const order: DocsIndexEntry['kind'][] = ['section', 'flag', 'env', 'rule'];
    const out: Array<{ heading: string; kind: DocsIndexEntry['kind']; items: DocsIndexEntry[] }> = [];
    for (const k of order) {
      const inner = byKind.get(k);
      if (!inner) continue;
      for (const [group, items] of inner) {
        out.push({ heading: group, kind: k, items });
      }
    }
    return out;
  }, [q, fuse]);

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Search documentation"
      shouldFilter={false}
    >
      <div className="flex items-center border-b border-border/40 px-3">
        <Search className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <Command.Input
          autoFocus
          value={q}
          onValueChange={setQ}
          placeholder="Search docs, flags, env vars, rules…"
          className="h-11 w-full bg-transparent pl-2 text-sm outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden text-[11px] text-muted-foreground sm:inline">Esc</kbd>
      </div>
      <Command.List className="max-h-[420px] overflow-y-auto py-2">
        {q.trim() === '' && (
          <Command.Group heading="Popular">
            {POPULAR_QUERIES.map((p) => (
              <Command.Item
                key={p}
                value={`popular:${p}`}
                data-popular-query=""
                onSelect={() => setQ(p)}
              >
                <span className="font-mono text-xs">{p}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}
        {grouped.length === 0 && q.trim() !== '' && (
          <Command.Empty>No results for &quot;{q}&quot;.</Command.Empty>
        )}
        {grouped.map((g, idx) => {
          // Plan 4 Phase 3 Inc 5 Task 5.13 (GAP 13) — emit a kind-level top
          // header the first time each canonical category appears, above
          // the existing per-group sub-heading (Input selection / Output /
          // Rules — Python / etc.). Keeps the existing two-tier grouping
          // (kind → group → items) but visually surfaces the kind so the
          // result list reads as Flags ▸ Input selection ▸ --diff rather
          // than just "Input selection ▸ --diff".
          const isFirstOfKind = idx === 0 || grouped[idx - 1].kind !== g.kind;
          return (
            <Command.Group key={`${g.kind}:${g.heading}`} heading={g.heading}>
              {isFirstOfKind && (
                <div
                  data-testid={`kind-header-${g.kind}`}
                  className="flex items-center gap-2 px-3 py-1 text-[10px] font-mono uppercase tracking-widest text-[var(--mg-danger)]"
                  aria-hidden="true"
                >
                  <span className="opacity-80">{KIND_ICON[g.kind]}</span>
                  <span>{KIND_LABEL[g.kind]}</span>
                </div>
              )}
              {g.items.map((item) => (
                <Command.Item
                  key={item.id}
                  value={`${item.kind}:${item.label}`}
                  onSelect={() => {
                    // rank=78: sanitize at emission. A docs-search query can
                    // contain a copy-pasted email / customer name / internal
                    // path — never ship the raw string to PostHog. Only the
                    // length + a one-bit "@" signal (used to detect mis-pasted
                    // emails) leave the browser.
                    emitMarketingEvent('docs_search_query', {
                      query: q.length > 64 ? '[truncated]' : q,
                      query_length: q.length,
                      has_at_sign: q.includes('@'),
                      result_kind: item.kind,
                      result_id: item.id,
                    });
                    onResultSelect(item);
                  }}
                  role="option"
                  aria-label={item.label}
                >
                  <div className="flex w-full items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        data-testid={`category-icon-${item.kind}`}
                        aria-hidden="true"
                        className="w-4 shrink-0 text-center text-[var(--mg-danger)]"
                      >
                        {KIND_ICON[item.kind]}
                      </span>
                      <span className="font-mono text-xs text-foreground">{item.label}</span>
                      <span className="truncate text-[11px] text-muted-foreground">{item.description}</span>
                    </span>
                    {item.enterpriseOnly && (
                      <Badge variant="default" className="shrink-0 text-[10px]">Enterprise</Badge>
                    )}
                  </div>
                </Command.Item>
              ))}
            </Command.Group>
          );
        })}
      </Command.List>
    </Command.Dialog>
  );
}

// Suppress unused-import lint warning — KIND_LABEL is exported for the DocsShell legend in Task 7.6.
export { KIND_LABEL };
