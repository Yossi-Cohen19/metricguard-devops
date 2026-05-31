import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const GLOBALS = readFileSync(
  resolve(__dirname, '../../src/app/globals.css'),
  'utf8',
);
const TAILWIND = readFileSync(
  resolve(__dirname, '../../tailwind.config.ts'),
  'utf8',
);

describe('Spec 1 §8.3 color tokens — globals.css :root', () => {
  for (const token of [
    '--mg-danger-glow',
    '--mg-danger',
    '--mg-warn',
    '--mg-ok',
    '--mg-info',
  ]) {
    it(`defines ${token} in :root`, () => {
      expect(GLOBALS).toMatch(new RegExp(`${token}\\s*:`));
    });
    it(`overrides ${token} in .dark`, () => {
      const occurrences = GLOBALS.split(`${token}:`).length - 1;
      expect(occurrences, `${token} should appear in both :root and .dark`).toBeGreaterThanOrEqual(2);
    });
  }

  it('defines the 5-stop severity-density scale', () => {
    for (let i = 1; i <= 5; i++) {
      expect(GLOBALS).toMatch(new RegExp(`--mg-severity-density-${i}\\s*:`));
    }
  });
});

describe('Spec 1 §8.2 motion tokens — globals.css :root', () => {
  it('defines --mg-duration-instant|fast|base|slow|slowest', () => {
    expect(GLOBALS).toMatch(/--mg-duration-instant:\s*50ms/);
    expect(GLOBALS).toMatch(/--mg-duration-fast:\s*120ms/);
    expect(GLOBALS).toMatch(/--mg-duration-base:\s*200ms/);
    expect(GLOBALS).toMatch(/--mg-duration-slow:\s*320ms/);
    expect(GLOBALS).toMatch(/--mg-duration-slowest:\s*480ms/);
  });

  it('defines --mg-ease-out-quart|in-quart|in-out-quart|snap|standard', () => {
    expect(GLOBALS).toMatch(/--mg-ease-out-quart:\s*cubic-bezier\(0\.25,\s*1,\s*0\.5,\s*1\)/);
    expect(GLOBALS).toMatch(/--mg-ease-in-quart:\s*cubic-bezier\(0\.5,\s*0,\s*0\.75,\s*0\)/);
    expect(GLOBALS).toMatch(/--mg-ease-in-out-quart:\s*cubic-bezier\(0\.76,\s*0,\s*0\.24,\s*1\)/);
    expect(GLOBALS).toMatch(/--mg-ease-snap:\s*cubic-bezier\(0\.32,\s*0\.72,\s*0,\s*1\)/);
    expect(GLOBALS).toMatch(/--mg-ease-standard:\s*cubic-bezier\(0\.4,\s*0,\s*0\.2,\s*1\)/);
  });

  it('reduced-motion gate collapses durations to 0.01ms (NOT 0)', () => {
    expect(GLOBALS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(GLOBALS).toMatch(/--mg-duration-instant:\s*0\.01ms/);
    expect(GLOBALS).toMatch(/--mg-duration-fast:\s*0\.01ms/);
    expect(GLOBALS).toMatch(/--mg-duration-base:\s*0\.01ms/);
    expect(GLOBALS).toMatch(/--mg-duration-slow:\s*0\.01ms/);
    expect(GLOBALS).toMatch(/--mg-duration-slowest:\s*0\.01ms/);
  });
});

describe('tailwind.config.ts exposes mg-* color tokens', () => {
  it('extends colors.mg with danger-glow / danger / warn / ok / info', () => {
    expect(TAILWIND).toMatch(/['"]?danger-glow['"]?\s*:\s*['"]hsl\(var\(--mg-danger-glow\)\)['"]/);
    expect(TAILWIND).toMatch(/['"]?danger['"]?\s*:\s*['"]hsl\(var\(--mg-danger\)\)['"]/);
    expect(TAILWIND).toMatch(/['"]?warn['"]?\s*:\s*['"]hsl\(var\(--mg-warn\)\)['"]/);
    expect(TAILWIND).toMatch(/['"]?ok['"]?\s*:\s*['"]hsl\(var\(--mg-ok\)\)['"]/);
    expect(TAILWIND).toMatch(/['"]?info['"]?\s*:\s*['"]hsl\(var\(--mg-info\)\)['"]/);
  });

  it('extends transitionDuration with mg-* tokens bound to CSS vars', () => {
    expect(TAILWIND).toMatch(/'mg-base'\s*:\s*'var\(--mg-duration-base\)'/);
  });
});
