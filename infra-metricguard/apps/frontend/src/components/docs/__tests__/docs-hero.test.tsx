import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('.docs-hero-top-border (globals.css)', () => {
  const css = readFileSync(
    join(process.cwd(), 'src/app/globals.css'),
    'utf8',
  );
  const block = css.split('.docs-hero-top-border::before')[1]?.split('}')[0] ?? '';
  it('uses a 2px height (not 1px)', () => {
    expect(/height:\s*2px/.test(block)).toBe(true);
  });
  it('uses opacity 0.55 or higher', () => {
    const m = /opacity:\s*([\d.]+)/.exec(block);
    expect(m).toBeTruthy();
    expect(parseFloat(m![1])).toBeGreaterThanOrEqual(0.55);
  });
  it('adds a soft glow via box-shadow on the ::before pseudo', () => {
    expect(/box-shadow:/.test(block)).toBe(true);
  });
});
