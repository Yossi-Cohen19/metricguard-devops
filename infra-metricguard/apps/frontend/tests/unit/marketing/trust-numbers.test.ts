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
    expect(SHARED_TRUST_NUMBERS.rulesCount).toBe('2,063');
    // Benchmark band (OSS-corpus scan funnel).
    expect(SHARED_TRUST_NUMBERS.filesScanned).toBe('~5M');
    expect(SHARED_TRUST_NUMBERS.candidatesAnalyzed).toBe('~258K');
    expect(SHARED_TRUST_NUMBERS.provenSafePercent).toBe('95%');
    expect(SHARED_TRUST_NUMBERS.trueDangersFound).toBe('5,667');
    expect(SHARED_TRUST_NUMBERS.monthlyCostModeled).toBe('~$34M/mo');
  });

  it('no marketing-page source file hard-codes the precision literal except trust-numbers.ts', () => {
    const files = walk(SRC).filter((f) => !f.endsWith('trust-numbers.ts') && !f.includes('/tests/') && !f.includes('/__tests__/'));
    const offenders = files.filter((f) => /94\.82%/.test(readFileSync(f, 'utf8')));
    expect(offenders, `precision literal hardcoded outside trust-numbers.ts:\n${offenders.join('\n')}`).toEqual([]);
  });
});
