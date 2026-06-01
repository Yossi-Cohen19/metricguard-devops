import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Plan 2 Inc 6 Task 6.10 — size-limit budget gate for /settings.
// Plan calls for `.size-limit.cjs`; the actual repo config is `.size-limit.json`
// (per Plan 1 Inc 1 Task 1.7), so we grep the JSON. Live `npx size-limit` is
// gated by `npm run size` in CI and requires a built `.next/` — this test just
// pins that the budget entry exists in the config file.
const CFG = resolve(__dirname, '../../.size-limit.json');

describe('Settings size-limit budget (Spec 2 §10)', () => {
  it('.size-limit.json contains a /settings entry with a numeric KB limit', () => {
    const src = readFileSync(CFG, 'utf8');
    expect(src).toMatch(/\/settings/);
    expect(src).toMatch(/"160 KB"/);
  });
});
