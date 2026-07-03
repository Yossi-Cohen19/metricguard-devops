import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('/docs route budget config', () => {
  it('size-limit declares a /docs route budget at 130 KB gz', () => {
    const cfg = readFileSync(resolve(__dirname, '../../.size-limit.json'), 'utf8');
    expect(cfg).toMatch(/app: \/docs/);
    expect(cfg).toMatch(/"130 KB"/);
  });

  it('size-limit declares the inclusive docs search/index route budget at 130 KB gz', () => {
    const cfg = readFileSync(resolve(__dirname, '../../.size-limit.json'), 'utf8');
    // 2026-06-29 b9d127a99 replaced the separate DocsSearch island budget
    // with an inclusive route-JS budget after the Next 15 chunk-path rebasing.
    expect(cfg).toMatch(/docs: search\/index inclusive route JS/);
    expect(cfg).toMatch(/"130 KB"/);
  });
});
