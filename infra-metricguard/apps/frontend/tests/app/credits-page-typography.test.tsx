import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE = resolve(__dirname, '../../src/app/(dashboard)/credits/page.tsx');
const LEDGER = resolve(__dirname, '../../src/components/credits/ledger-table.client.tsx');
const BUNDLE_LADDER = resolve(__dirname, '../../src/components/credits/bundle-ladder.tsx');

describe('credits page typography (Plan 4 Inc 10 Task 9)', () => {
  const page = readFileSync(PAGE, 'utf8');
  const ledger = readFileSync(LEDGER, 'utf8');
  const ladder = readFileSync(BUNDLE_LADDER, 'utf8');

  it('page H1 is display-tier: text-5xl or text-6xl with tracking-tight or tracking-tighter', () => {
    expect(page).toMatch(/<h1\s+className="(?:[^"]*\s)?text-(?:5xl|6xl)(?:[^"]*\s)?tracking-(?:tight|tighter)/);
  });

  it('outer container uses py-12 (generous whitespace) not py-8', () => {
    expect(page).toMatch(/py-12/);
    expect(page).not.toMatch(/py-8\b/);
  });

  it('LedgerTable section heading is text-2xl font-bold (lifted from text-xl font-semibold)', () => {
    expect(ledger).toMatch(/id="ledger-h"\s+className="text-2xl font-bold/);
  });

  it('BundleLadder section heading is text-2xl font-bold tracking-tight', () => {
    expect(ladder).toMatch(/id="bundle-ladder-h"\s+className="text-2xl font-bold tracking-tight/);
  });
});
