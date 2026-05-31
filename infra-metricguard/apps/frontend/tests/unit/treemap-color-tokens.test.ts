import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8');

function extractBlock(selector: string): string {
  const re = new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]+)\\}`, 'm');
  const m = css.match(re);
  if (!m) throw new Error(`Selector ${selector} not found in globals.css`);
  return m[1];
}

describe('severity-density tokens', () => {
  const REQUIRED = ['--mg-density-clean', '--mg-density-1', '--mg-density-2', '--mg-density-3', '--mg-density-4', '--mg-density-5'];

  it.each(REQUIRED)('declares %s in :root (light mode)', (token) => {
    expect(extractBlock(':root')).toMatch(new RegExp(`${token}\\s*:`));
  });

  it.each(REQUIRED)('declares %s in .dark', (token) => {
    expect(extractBlock('.dark')).toMatch(new RegExp(`${token}\\s*:`));
  });

  it('density-5 is darker (lower lightness) than density-1 in light mode', () => {
    const light = extractBlock(':root');
    const d1 = /--mg-density-1\s*:\s*\d+\s+\d+%\s+(\d+)%/.exec(light);
    const d5 = /--mg-density-5\s*:\s*\d+\s+\d+%\s+(\d+)%/.exec(light);
    expect(d1).not.toBeNull();
    expect(d5).not.toBeNull();
    expect(Number(d5![1])).toBeLessThan(Number(d1![1]));
  });

  it('density-5 is lighter (higher lightness) than density-1 in dark mode (inverts per spec §8.3)', () => {
    const dark = extractBlock('.dark');
    const d1 = /--mg-density-1\s*:\s*\d+\s+\d+%\s+(\d+)%/.exec(dark);
    const d5 = /--mg-density-5\s*:\s*\d+\s+\d+%\s+(\d+)%/.exec(dark);
    expect(d1).not.toBeNull();
    expect(d5).not.toBeNull();
    expect(Number(d5![1])).toBeGreaterThan(Number(d1![1]));
  });
});
