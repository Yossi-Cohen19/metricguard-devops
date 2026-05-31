import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC = resolve(__dirname, '../../src');
const ALLOWED_FILES = [
  'app/globals.css', // token definition lives here
];
const ALLOWED_DIR_PREFIX = 'components/hero/'; // hero-only neon

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|css|scss)$/.test(name)) out.push(p);
  }
  return out;
}

describe('Spec §10 Risk 8 — --mg-danger-glow scope enforcement', () => {
  it('appears ONLY in components/hero/** or app/globals.css', () => {
    const offenders: string[] = [];
    for (const abs of walk(SRC)) {
      const rel = relative(SRC, abs).replace(/\\/g, '/');
      const src = readFileSync(abs, 'utf8');
      if (!src.includes('--mg-danger-glow') && !src.includes('mg-danger-glow')) continue;
      const allowed =
        ALLOWED_FILES.includes(rel) || rel.startsWith(ALLOWED_DIR_PREFIX);
      if (!allowed) offenders.push(rel);
    }
    expect(
      offenders,
      `--mg-danger-glow may only appear in components/hero/** (Spec §10 Risk 8). Offenders:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });
});
