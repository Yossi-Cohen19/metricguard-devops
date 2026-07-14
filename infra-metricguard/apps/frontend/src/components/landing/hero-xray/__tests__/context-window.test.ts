import { describe, expect, it } from 'vitest';

import { XRAY_SAMPLES } from '@/lib/marketing/xray-samples';
import { getContextWindow } from '../context-window';

const SEVEN_LINES = 'one\ntwo\nthree\nfour\nfive\nsix\nseven';

describe('getContextWindow', () => {
  it.each([
    ['first', 1, [1, 2, 3], false, true],
    ['second', 2, [1, 2, 3, 4], false, true],
    ['middle', 4, [2, 3, 4, 5, 6], true, true],
    ['penultimate', 6, [4, 5, 6, 7], true, false],
    ['final', 7, [5, 6, 7], true, false],
  ])(
    'bounds the %s highlight without renumbering lines',
    (_label, highlightLine, lineNumbers, leading, trailing) => {
      const result = getContextWindow(SEVEN_LINES, highlightLine as number);

      expect(result.lines.map((line) => line.lineNumber)).toEqual(lineNumbers);
      expect(result.hasLeadingEllipsis).toBe(leading);
      expect(result.hasTrailingEllipsis).toBe(trailing);
    },
  );

  it('preserves blank lines exactly', () => {
    expect(getContextWindow('one\n\nthree', 2).lines).toEqual([
      { lineNumber: 1, text: 'one' },
      { lineNumber: 2, text: '' },
      { lineNumber: 3, text: 'three' },
    ]);
  });

  it.each([
    ['zero highlight', 0, 2],
    ['highlight after final line', 8, 2],
    ['fractional highlight', 1.5, 2],
    ['negative radius', 1, -1],
    ['fractional radius', 1, 1.5],
  ])('rejects %s', (_label, highlightLine, radius) => {
    expect(() => getContextWindow(SEVEN_LINES, highlightLine as number, radius as number)).toThrow(
      RangeError,
    );
  });

  it('keeps every approved sample valid and renders at most five mobile lines', () => {
    for (const sample of Object.values(XRAY_SAMPLES)) {
      const result = getContextWindow(sample.code, sample.highlightLine);
      expect(result.lines.length).toBeLessThanOrEqual(5);
      expect(result.lines.length).toBeGreaterThan(0);
      expect(result.lines.some((line) => line.lineNumber === sample.highlightLine)).toBe(true);
    }
  });

  it('pins the approved end-boundary samples', () => {
    const go = getContextWindow(XRAY_SAMPLES.go.code, XRAY_SAMPLES.go.highlightLine);
    expect(XRAY_SAMPLES.go.code.split('\n')).toHaveLength(11);
    expect(go.lines.map((line) => line.lineNumber)).toEqual([6, 7, 8, 9, 10]);
    expect([go.hasLeadingEllipsis, go.hasTrailingEllipsis]).toEqual([true, true]);

    const lua = getContextWindow(XRAY_SAMPLES.lua.code, XRAY_SAMPLES.lua.highlightLine);
    expect([XRAY_SAMPLES.lua.highlightLine, XRAY_SAMPLES.lua.code.split('\n').length]).toEqual([8, 8]);
    expect(lua.lines.map((line) => line.lineNumber)).toEqual([6, 7, 8]);
    expect([lua.hasLeadingEllipsis, lua.hasTrailingEllipsis]).toEqual([true, false]);

    const python = getContextWindow(XRAY_SAMPLES.py.code, XRAY_SAMPLES.py.highlightLine);
    expect([XRAY_SAMPLES.py.highlightLine, XRAY_SAMPLES.py.code.split('\n').length]).toEqual([9, 10]);
    expect(python.lines.map((line) => line.lineNumber)).toEqual([7, 8, 9, 10]);

    const sql = getContextWindow(XRAY_SAMPLES.sql.code, XRAY_SAMPLES.sql.highlightLine);
    expect([XRAY_SAMPLES.sql.highlightLine, XRAY_SAMPLES.sql.code.split('\n').length]).toEqual([7, 8]);
    expect(sql.lines.map((line) => line.lineNumber)).toEqual([5, 6, 7, 8]);
  });
});
