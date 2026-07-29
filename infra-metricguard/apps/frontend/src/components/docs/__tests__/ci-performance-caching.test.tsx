import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('/docs CI performance and caching guidance', () => {
  const src = readFileSync(
    join(process.cwd(), 'src/app/(public)/docs/page.tsx'),
    'utf8',
  );

  // 2026-07-30: this spec asserted that the measured timing and cache-size rows
  // are PUBLISHED. The performance-claim freeze withheld them, so the rows are
  // kept in source for a mechanical rebind but their render is gated. The
  // assertion now covers both halves: the data survives, and the gate is shut.
  it('keeps the measured timing and cache-size rows behind the performance gate', () => {
    expect(src).toContain('CI performance & caching');
    expect(src).toContain('145.5s');
    expect(src).toContain('26.7s');
    expect(src).toContain('207.7 MiB');
    expect(src).toContain('853.0 MiB');
    expect(src).toContain('784.0 MiB + 244.1 MiB');
    expect(src).toContain('const SHOW_PERFORMANCE_BENCHMARKS = false');
  });

  it('does not publish a hosted-CI slowdown multiplier while the freeze holds', () => {
    expect(src).not.toMatch(/commonly \d+-\d+x slower/);
  });

  it('answers how ephemeral runners get warm caches', () => {
    expect(src).toContain("CI provider&apos;s cache service, not in git");
    expect(src).toContain('10 GB per');
    expect(src).toMatch(/self-hosted\s+or\s+persistent\s+runners/);
  });

  it('includes workflow-level actions/cache snippets for every SSA dependency layer', () => {
    expect(src).toContain('actions/cache@v4');
    expect(src).toContain('~/go/pkg/mod');
    expect(src).toContain('~/.m2/repository');
    expect(src).toContain('~/.nuget/packages');
    expect(src).toContain('node_modules');
    expect(src).toContain('~/.metricguard/prescan_cache');
  });

  it('states the diff-scan and no-deep-scan tradeoffs', () => {
    expect(src).toContain('--diff origin/main');
    expect(src).toContain('still load the module or project root');
    expect(src).toContain('MG_NO_DEEP_SCAN=1');
    expect(src).toContain('recall drops');
  });
});
