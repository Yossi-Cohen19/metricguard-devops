import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '../../src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe('framer-motion → motion migration', () => {
  const files = walk(SRC);

  it('no source file imports from "framer-motion"', () => {
    const offenders = files.filter((f) => {
      const src = readFileSync(f, 'utf8');
      return /from\s+['"]framer-motion['"]/.test(src);
    });
    expect(offenders, `still importing framer-motion:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('package.json depends on motion, not framer-motion', () => {
    const pkg = JSON.parse(
      readFileSync(resolve(__dirname, '../../package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['framer-motion']).toBeUndefined();
    expect(pkg.dependencies['motion']).toBeDefined();
    expect(pkg.dependencies['motion']!.replace(/^[\^~]/, '')).toMatch(/^12\.40\./);
  });
});
