'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { VersionDropdown } from './version-dropdown.client';
import { DocsSearchInput } from './docs-search-input.client';

type DocsHeroProps = {
  version: string;
  lastUpdated: string;
  onOpenSearch: () => void;
};

const UTILITY_CHIPS: { label: string; href: string }[] = [
  { label: 'Quickstart', href: '/docs#quickstart' },
  { label: 'CLI reference', href: '/docs#cli-reference' },
  { label: 'CI/CD', href: '/docs#ci-cd' },
  { label: 'Troubleshooting', href: '/docs#troubleshooting' },
];

function relative(iso: string): string {
  const then = new Date(iso).getTime();
  const days = Math.max(0, Math.floor((Date.now() - then) / 86_400_000));
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toISOString().slice(0, 10);
}

export function DocsHero({ version, lastUpdated, onOpenSearch }: DocsHeroProps) {
  // rank=57: relative(lastUpdated) calls Date.now() which differs between
  // SSR and client → hydration mismatch on the "Last updated …" line.
  // Seed with the ISO date slice (stable across SSR/client) and swap to
  // the relative form post-mount.
  const [updatedLabel, setUpdatedLabel] = useState<string>(() =>
    lastUpdated ? lastUpdated.slice(0, 10) : '',
  );
  useEffect(() => {
    setUpdatedLabel(relative(lastUpdated));
  }, [lastUpdated]);

  return (
    <section className="relative docs-hero-top-border border-b border-border bg-background">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-6 py-12 md:py-14">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              data-testid="docs-hero-eyebrow"
              className="font-mono text-xs font-semibold uppercase tracking-widest text-[var(--mg-danger)]"
            >
              Documentation
            </span>
            <span className="text-muted-foreground/50">·</span>
            <VersionDropdown current={version} />
          </div>
          <span className="text-xs text-muted-foreground/70" title={lastUpdated}>
            Last updated {updatedLabel}
          </span>
        </div>

        <div className="flex flex-col gap-3 md:gap-4">
          <h1 className="text-5xl font-black leading-none tracking-tight md:text-6xl">
            Find every cardinality bomb. Before production does.
          </h1>
          <p
            data-testid="docs-hero-lede"
            className="max-w-2xl text-base text-foreground/90 leading-relaxed md:text-xl"
          >
            CLI reference, scan flags, output formats, CI recipes, and rule explanations.
            Tracked against the live argparse definitions on every release.
          </p>
        </div>

        <DocsSearchInput onOpen={onOpenSearch} />

        <div className="flex flex-wrap gap-2">
          {UTILITY_CHIPS.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              className="inline-flex h-7 items-center rounded-full border border-border/60 px-3 font-mono text-[11px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
            >
              {c.label}
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
