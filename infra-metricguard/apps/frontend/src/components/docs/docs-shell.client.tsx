'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { NavSidebar } from './nav-sidebar.client';
import { TocSidebar, type TocEntry } from './toc-sidebar';
import { DocsHero } from './docs-hero';
import { DocsSearch } from './docs-search.client';
import type { DocsSection } from '@/app/(public)/docs/_data/section-manifest';
import type { DocsIndexEntry } from './docs-search-index';

type DocsShellProps = {
  sections: DocsSection[];
  toc: TocEntry[];
  version?: string;
  lastUpdated?: string;
  children: ReactNode;
};

export function DocsShell({
  sections,
  toc,
  version = 'v1.0.0',
  lastUpdated = new Date().toISOString(),
  children,
}: DocsShellProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);

  const onResult = useCallback((entry: DocsIndexEntry) => {
    setPaletteOpen(false);
    // Scroll + 480ms slow-highlight (spec §7.3).
    const id = entry.anchor.replace(/^#/, '');
    const target = document.getElementById(id);
    if (!target) {
      window.location.hash = entry.anchor;
      return;
    }
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.add('mg-docs-search-flash');
    window.setTimeout(() => target.classList.remove('mg-docs-search-flash'), 480);
    history.replaceState(null, '', `/docs${entry.anchor}`);
  }, []);

  return (
    <>
      <DocsHero
        version={version}
        lastUpdated={lastUpdated}
        onOpenSearch={() => setPaletteOpen(true)}
      />
      <div
        data-docs-grid
        className="mx-auto grid max-w-[1280px] gap-8 px-6 py-12 md:py-16 lg:grid-cols-[240px_1fr_220px] lg:gap-10"
      >
        <NavSidebar sections={sections} />
        <article role="article" className="min-w-0 space-y-20">{children}</article>
        <TocSidebar entries={toc} />
      </div>
      <DocsSearch
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onResultSelect={onResult}
      />
    </>
  );
}
