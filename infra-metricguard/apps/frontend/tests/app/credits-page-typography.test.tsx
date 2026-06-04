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
    // Plan 4 Phase 3 Inc 13 Task 13.9 — H1 is now wrapped by <PageH1> so
    // it carries a lucide icon prefix. The display-tier type ramp is
    // forwarded via the className override. Match either the literal
    // <h1 ...> (pre-Inc-13) or <PageH1 ... className="..."> (post-Inc-13).
    expect(page).toMatch(
      /<(?:h1|PageH1)[^>]*\bclassName=["'][^"']*\btext-(?:5xl|6xl)\b[^"']*\btracking-(?:tight|tighter)\b/,
    );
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
