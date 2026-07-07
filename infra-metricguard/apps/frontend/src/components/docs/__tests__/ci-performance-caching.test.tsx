import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('/docs CI performance and caching guidance', () => {
  const src = readFileSync(
    join(process.cwd(), 'src/app/(public)/docs/page.tsx'),
    'utf8',
  );

  it('publishes the lane 56/58 measured timing and cache-size rows', () => {
    expect(src).toContain('CI performance & caching');
    expect(src).toContain('145.5s');
    expect(src).toContain('26.7s');
    expect(src).toContain('207.7 MiB');
    expect(src).toContain('853.0 MiB');
    expect(src).toContain('784.0 MiB + 244.1 MiB');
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
