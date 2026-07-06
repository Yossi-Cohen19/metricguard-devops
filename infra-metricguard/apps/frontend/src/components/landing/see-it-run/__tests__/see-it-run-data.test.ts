import { describe, it, expect } from 'vitest';
import {
  SCAN,
  PROVENANCE,
  COMMAND,
  ENGINE_LAYERS,
  fmtMonthly,
  fmtAnnual,
} from '../see-it-run-data';

describe('see-it-run-data accuracy invariants', () => {
  it('matches the real check.md argo-cd scan numbers', () => {
    expect(SCAN.trueDanger.count).toBe(107);
    expect(SCAN.trueDanger.monthlyUsd).toBe(244660.26);
    expect(SCAN.needsReview.count).toBe(2);
    expect(SCAN.noise.count).toBe(118);
    expect(SCAN.totalFindings).toBe(227);
    expect(SCAN.filesScanned).toBe(1726);
    expect(SCAN.grade).toBe('F');
  });
  it('repo label is anonymized (no real OSS project name)', () => {
    expect(SCAN.repoLabel).toBe('example-service');
    expect(JSON.stringify(SCAN).toLowerCase()).not.toContain('argo');
  });
  it('annual = monthly x 12 (no drift)', () => {
    expect(SCAN.trueDanger.annualUsd).toBeCloseTo(244660.26 * 12, 2);
    expect(fmtAnnual()).toBe('$2.94M/yr');
    expect(fmtMonthly()).toBe('$244,660/mo');
  });
  it('only ships real CLI flags', () => {
    expect(COMMAND).toBe('metricguard scan . --workers 10 --upload --fail-on high');
  });
  it('carries provenance pointing at the real artifact', () => {
    expect(PROVENANCE).toContain('check.md');
  });
  it('pins the customer-facing active engine labels', () => {
    const text = JSON.stringify(ENGINE_LAYERS);
    expect(text).toContain('22 DFA Engines');
    expect(text).toContain('Inter-Procedural Analyzers (2)');
    expect(text).not.toContain('YAML / JSON / TOML');
    expect(text).not.toContain('Inter-Procedural (2)');
  });
  it('signal counts sum to total findings', () => {
    expect(SCAN.trueDanger.count + SCAN.needsReview.count + SCAN.noise.count)
      .toBe(SCAN.totalFindings);
  });
});
