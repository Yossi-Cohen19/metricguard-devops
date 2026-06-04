import { describe, it, expect } from 'vitest';
import { XRAY_SAMPLES, getXraySample, type XraySampleLang } from '@/lib/marketing/xray-samples';

const LANGS: XraySampleLang[] = [
  'go',
  'py',
  'ts',
  'java',
  'cs',
  'rs',
  'js',
  'rb',
  'php',
  'cpp',
  'scala',
  'swift',
  'dart',
  'ex',
  'lua',
  'kt',
  'groovy',
  'hcl',
  'sh',
  'sql',
  'json',
  'yaml',
];

describe('XRAY_SAMPLES', () => {
  it('has exactly the 22 spec-mandated languages', () => {
    expect(Object.keys(XRAY_SAMPLES).sort()).toEqual([...LANGS].sort());
  });

  for (const lang of LANGS) {
    it(`${lang} sample has 7-22 lines, valid highlightLine, 3 taint hops, positive dollar`, () => {
      const s = getXraySample(lang);
      const lines = s.code.split('\n');
      expect(lines.length).toBeGreaterThanOrEqual(7);
      expect(lines.length).toBeLessThanOrEqual(22);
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
