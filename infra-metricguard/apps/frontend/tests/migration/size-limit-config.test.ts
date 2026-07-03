import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const CONFIG = resolve(__dirname, '../../.size-limit.json');
const PKG = resolve(__dirname, '../../package.json');

describe('size-limit CI gate config — Spec §9.2', () => {
  it('.size-limit.json exists', () => {
    expect(existsSync(CONFIG)).toBe(true);
  });

  it('dashboard routes budget is 130 KB gzip (Spec §12 ceiling post-Task-7.8)', () => {
    const cfg = JSON.parse(readFileSync(CONFIG, 'utf8')) as Array<{
      name: string;
      path: string | string[];
      limit: string;
      gzip?: boolean;
    }>;

    const overview = cfg.find((e) => e.name === 'Dashboard /overview first-load JS');
    expect(overview, 'must define Dashboard /overview first-load JS entry').toBeDefined();
    expect(overview!.limit).toBe('130 KB');
    expect(overview!.gzip).toBe(true);

    const hotspot = cfg.find((e) => e.name === 'Dashboard /cost-hotspot first-load JS');
    expect(hotspot, 'must define Dashboard /cost-hotspot first-load JS entry').toBeDefined();
    expect(hotspot!.limit).toBe('130 KB');
    expect(hotspot!.gzip).toBe(true);

    // 2026-06-29 b9d127a99 rebased the shared chunk budget for the
    // Next 15.5 / React 19 baseline and annotated the entry name.
    const framework = cfg.find((e) => e.name.startsWith('Shared framework chunks'));
    expect(framework, 'must define Shared framework chunks entry').toBeDefined();
    expect(framework!.limit).toBe('65 KB');
    expect(framework!.gzip).toBe(true);
  });

  it('package.json wires size-limit binary + uses preset-app', () => {
    const pkg = JSON.parse(readFileSync(PKG, 'utf8')) as {
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.scripts.size).toBe('size-limit');
    expect(pkg.devDependencies['@size-limit/preset-app']).toBeDefined();
  });
});
