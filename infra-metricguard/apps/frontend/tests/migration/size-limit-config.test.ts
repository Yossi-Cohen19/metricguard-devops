import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const CONFIG = resolve(__dirname, '../../.size-limit.json');
const PKG = resolve(__dirname, '../../package.json');

describe('size-limit CI gate config — Spec §9.2', () => {
  it('.size-limit.json exists', () => {
    expect(existsSync(CONFIG)).toBe(true);
  });

  it('dashboard route budget is 130 KB target / 200 KB ceiling', () => {
    const cfg = JSON.parse(readFileSync(CONFIG, 'utf8')) as Array<{
      name: string;
      path: string | string[];
      limit: string;
      gzip?: boolean;
    }>;

    const dashboard = cfg.find((e) => e.name === 'dashboard-route-initial-js');
    expect(dashboard, 'must define dashboard-route-initial-js entry').toBeDefined();
    expect(dashboard!.limit).toBe('200 KB');
    expect(dashboard!.gzip).toBe(true);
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
