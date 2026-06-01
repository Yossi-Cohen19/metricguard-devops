import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const SETTINGS_SURFACES = [
  resolve(__dirname, '../../src/app/(dashboard)/settings'),
  resolve(__dirname, '../../src/components/dashboard'),
  resolve(__dirname, '../../src/app/api/proxy/clerk'),
  resolve(__dirname, '../../src/app/api/proxy/integrations'),
  resolve(__dirname, '../../src/app/api/proxy/org-metadata'),
  resolve(__dirname, '../../src/lib/settings'),
];

describe('Settings increment honors cinematic-D boundary (Spec §3, Risk #26)', () => {
  it('no Settings surface imports or references --mg-danger-glow', () => {
    const offenders: string[] = [];
    for (const dir of SETTINGS_SURFACES) {
      try {
        for (const f of walk(dir)) {
          if (/--mg-danger-glow/.test(readFileSync(f, 'utf8'))) offenders.push(f);
        }
      } catch {
        // directory missing → skip
      }
    }
    expect(offenders, `--mg-danger-glow leaked into Settings:\n${offenders.join('\n')}`).toEqual([]);
  });
});
