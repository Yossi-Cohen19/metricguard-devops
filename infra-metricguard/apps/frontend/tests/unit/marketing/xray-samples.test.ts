import { describe, it, expect } from 'vitest';
import { XRAY_SAMPLES, getXraySample, type XraySampleLang } from '@/lib/marketing/xray-samples';

const LANGS: XraySampleLang[] = ['go', 'py', 'ts', 'java'];

describe('XRAY_SAMPLES', () => {
  it('has exactly the 4 spec-mandated languages', () => {
    expect(Object.keys(XRAY_SAMPLES).sort()).toEqual([...LANGS].sort());
  });

  for (const lang of LANGS) {
    it(`${lang} sample has 8-12 lines, valid highlightLine, 3 taint hops, positive dollar`, () => {
      const s = getXraySample(lang);
      const lines = s.code.split('\n');
      expect(lines.length).toBeGreaterThanOrEqual(8);
      expect(lines.length).toBeLessThanOrEqual(12);
      expect(s.highlightLine).toBeGreaterThanOrEqual(1);
      expect(s.highlightLine).toBeLessThanOrEqual(lines.length);
      expect(s.taintHops).toHaveLength(3);
      expect(s.taintHops[0].role).toBe('source');
      expect(s.taintHops[1].role).toBe('param');
      expect(s.taintHops[2].role).toBe('sink');
      expect(s.dollarEstimate).toBeGreaterThan(0);
      expect(s.language).toBe(lang);
    });
  }

  it('getXraySample("go") matches XRAY_SAMPLES.go', () => {
    expect(getXraySample('go')).toBe(XRAY_SAMPLES.go);
  });
});
