import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('/docs route budget config', () => {
  it('size-limit declares a /docs route budget at 130 KB gz', () => {
    const cfg = readFileSync(resolve(__dirname, '../../.size-limit.json'), 'utf8');
    expect(cfg).toMatch(/app: \/docs/);
    expect(cfg).toMatch(/"130 KB"/);
  });

  it('size-limit declares a DocsSearch island sub-budget at 12 KB gz', () => {
    const cfg = readFileSync(resolve(__dirname, '../../.size-limit.json'), 'utf8');
    expect(cfg).toMatch(/docs: search island/);
    expect(cfg).toMatch(/"12 KB"/);
  });
});
