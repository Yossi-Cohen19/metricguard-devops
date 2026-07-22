import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

const SRC = resolve(__dirname, '../../../src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe('SHARED_TRUST_NUMBERS source-of-truth', () => {
  it('exports the locked headline metrics', () => {
    expect(SHARED_TRUST_NUMBERS.trapsCount).toBe('20,000+');
    expect(SHARED_TRUST_NUMBERS.ossRepos).toBe('1,500+');
    expect(SHARED_TRUST_NUMBERS.precisionPercent).toBe('94.82%');
    expect(SHARED_TRUST_NUMBERS.fpSuppressionPercent).toBe('94.4%');
    expect(SHARED_TRUST_NUMBERS.languages).toBe('22');
    expect(SHARED_TRUST_NUMBERS.platforms).toBe('40+');
    // 2026-07-22 (D-15): was '2,063' — the pre-rules-precision-campaign figure.
    // Canonical count is 2,004 `- id:` items across the 22 shipped rule packs.
    expect(SHARED_TRUST_NUMBERS.rulesCount).toBe('2,004');
    // Benchmark band (OSS-corpus scan funnel).
    expect(SHARED_TRUST_NUMBERS.filesScanned).toBe('~5M');
    expect(SHARED_TRUST_NUMBERS.candidatesAnalyzed).toBe('~258K');
    expect(SHARED_TRUST_NUMBERS.provenSafePercent).toBe('95%');
    expect(SHARED_TRUST_NUMBERS.trueDangersFound).toBe('5,667');
    expect(SHARED_TRUST_NUMBERS.monthlyCostModeled).toBe('~$34M/mo');
  });

  // This guard previously covered ONLY the precision literal, which is how five
  // rendered surfaces (docs layer diagram, pricing build-vs-buy, landing CLI
  // banner, preview findings CTA, proof/engine strips) went on shipping
  // rulesCount '2,063' for the whole rules-precision campaign. Widened 2026-07-22
  // to every distinctive headline value, plus the retired literal itself.
  const GUARDED = [
    'rulesCount',
    'ossRepos',
    'trapsCount',
    'precisionPercent',
    'fpSuppressionPercent',
    'trueDangersFound',
    'monthlyCostModeled',
  ] as const;

  /** Strip comments so prose *about* a number is not a violation. */
  const code = (f: string) =>
    readFileSync(f, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

  const marketingSources = () =>
    walk(SRC).filter(
      (f) => !f.endsWith('trust-numbers.ts') && !f.includes('/tests/') && !f.includes('/__tests__/'),
    );

  it.each(GUARDED)('no marketing-page source file hard-codes %s except trust-numbers.ts', (key) => {
    const literal = SHARED_TRUST_NUMBERS[key];
    const offenders = marketingSources().filter((f) => code(f).includes(literal));
    expect(
      offenders,
      `import SHARED_TRUST_NUMBERS.${key} instead of hard-coding "${literal}":\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('the retired rules-count literal 2,063 appears nowhere in src', () => {
    const offenders = marketingSources().filter((f) => code(f).includes('2,063'));
    expect(offenders, `stale rules count still rendered:\n${offenders.join('\n')}`).toEqual([]);
  });
});
