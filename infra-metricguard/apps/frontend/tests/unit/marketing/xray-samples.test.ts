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
    it(`${lang} sample matches the approved Stage 1.6 landing-hero contract`, () => {
      const s = getXraySample(lang);
      const lines = s.code.split('\n');
      const copy = [
        s.whyRisky,
        s.costLine,
        s.remediation.subtitle,
        s.remediation.explanation,
        ...s.remediation.codeBefore,
        ...s.remediation.codeAfter,
      ].join('\n');

      expect(lines.length).toBeGreaterThanOrEqual(6);
      expect(lines.length).toBeLessThanOrEqual(16);
      expect(s.highlightLine).toBeGreaterThanOrEqual(1);
      expect(s.highlightLine).toBeLessThanOrEqual(lines.length);
      expect(s.taintHops.length).toBeGreaterThanOrEqual(1);
      expect(s.taintHops.length).toBeLessThanOrEqual(3);
      expect(s.taintHops.at(-1)?.role).toBe('sink');
      if (s.taintHops.length > 1) {
        expect(s.taintHops[0]?.role).toBe('source');
      }
      expect(s.vendor).toBeTruthy();
      expect(s.platform).toBeTruthy();
      expect(s.labelKind).toBeTruthy();
      expect(s.ruleId).toMatch(/^MG-/);
      expect(s.costLine).toBeTruthy();
      expect(s.remediation.codeBefore.length).toBeGreaterThanOrEqual(1);
      expect(s.remediation.codeAfter.length).toBeGreaterThanOrEqual(1);
      for (const line of s.remediation.codeBefore) {
        expect(lines).toContain(line);
      }
      expect(copy).not.toMatch(/\b(auto-?fix|automatic fix|automated fix)\b/i);
      expect(copy).not.toMatch(/\$[0-9][0-9,]*(?:\.\d+)?\/mo/i);
      expect(s.language).toBe(lang);
    });
  }

  it('getXraySample("go") matches XRAY_SAMPLES.go', () => {
    expect(getXraySample('go')).toBe(XRAY_SAMPLES.go);
  });
});
