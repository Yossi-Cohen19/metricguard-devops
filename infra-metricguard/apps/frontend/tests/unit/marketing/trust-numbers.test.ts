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
  // 2026-07-30: the eight measured benchmark figures (precision, FP
  // suppression, and the whole OSS-corpus funnel) were withheld pending a
  // dated, approved benchmark artifact, so this spec pins the surviving
  // CAPABILITY inventory only. The inverse pin — that none of the withheld
  // literals is rendered anywhere — is the WITHHELD test below.
  it('exports the locked capability-inventory metrics', () => {
    expect(SHARED_TRUST_NUMBERS.trapsCount).toBe('20,000+');
    expect(SHARED_TRUST_NUMBERS.languages).toBe('22');
    // 2026-07-30: was '40+'; the canonical detected-platform count is 43+.
    expect(SHARED_TRUST_NUMBERS.platforms).toBe('43+');
    // 2026-07-22 (D-15): was '2,063' — the pre-rules-precision-campaign figure.
    // Canonical count is 2,004 `- id:` items across the 22 shipped rule packs.
    expect(SHARED_TRUST_NUMBERS.rulesCount).toBe('2,004');
    expect(SHARED_TRUST_NUMBERS.dfaEngines).toBe('22');
    expect(SHARED_TRUST_NUMBERS.ssaEngines).toBe('5');
  });

  it('does not re-export any withheld benchmark figure', () => {
    for (const key of [
      'precisionPercent',
      'fpSuppressionPercent',
      'ossRepos',
      'filesScanned',
      'candidatesAnalyzed',
      'provenSafePercent',
      'trueDangersFound',
      'monthlyCostModeled',
    ]) {
      expect(
        Object.hasOwn(SHARED_TRUST_NUMBERS, key),
        `${key} is withheld: restore it only with an approved benchmark artifact`,
      ).toBe(false);
    }
  });

  // This guard previously covered ONLY the precision literal, which is how five
  // rendered surfaces (docs layer diagram, pricing build-vs-buy, landing CLI
  // banner, preview findings CTA, proof/engine strips) went on shipping
  // rulesCount '2,063' for the whole rules-precision campaign. Widened 2026-07-22
  // to every distinctive headline value, plus the retired literal itself.
  const GUARDED = ['rulesCount', 'trapsCount'] as const;

  /**
   * Literals of the withheld benchmark figures. None of them may reappear in
   * rendered source while the claim hold is in force — not via trust-numbers,
   * not inline, not in a component that was "just kept for the rebind".
   */
  const WITHHELD_LITERALS = [
    '94.82%',
    '94.4%',
    '1,500+',
    '~5M',
    '~258K',
    '5,667',
    '~$34M/mo',
  ] as const;

  /**
   * Phrase-level guards. A withheld figure can ship as PROSE rather than a
   * token, which the literal list above cannot catch — provenSafePercent did
   * exactly that in the landing Verdict explainer, and a bare '95%' literal is
   * unusable as a guard because SVG gradients legitimately use offset="95%".
   * Each pattern therefore describes the CLAIM, not the number.
   */
  const WITHHELD_PHRASES: readonly RegExp[] = [
    /\d+(?:\.\d+)?%\s+(?:are|is)\s+proven\s+safe/i,
    /proven\s+safe\s*[:\-—]?\s*\d+(?:\.\d+)?%/i,
    /\d+(?:\.\d+)?%\s+precision/i,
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

  it.each(WITHHELD_LITERALS)('the withheld benchmark literal %s is rendered nowhere', (literal) => {
    const offenders = marketingSources().filter((f) => code(f).includes(literal));
    expect(
      offenders,
      `"${literal}" is on hold pending an approved benchmark artifact:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it.each(WITHHELD_PHRASES)('no withheld claim ships as prose: %s', (pattern) => {
    const offenders = marketingSources().filter((f) => pattern.test(code(f)));
    expect(
      offenders,
      `a withheld benchmark claim is rendered as prose (the literal guard cannot ` +
        `see this shape) — de-number the copy or gate it:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('the retired rules-count literal 2,063 appears nowhere in src', () => {
    const offenders = marketingSources().filter((f) => code(f).includes('2,063'));
    expect(offenders, `stale rules count still rendered:\n${offenders.join('\n')}`).toEqual([]);
  });
});
