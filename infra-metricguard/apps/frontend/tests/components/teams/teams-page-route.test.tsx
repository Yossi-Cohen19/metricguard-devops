import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE = resolve(__dirname, '../../../src/app/(dashboard)/teams/page.tsx');

describe('app/(dashboard)/teams/page.tsx contract', () => {
  const src = readFileSync(PAGE, 'utf8');

  it('stays an RSC (no "use client" directive at file top)', () => {
    expect(src.split('\n')[0]).not.toMatch(/use client/);
  });

  it('imports and renders the new TeamsShell (client) + WallOfFame (RSC)', () => {
    expect(src).toMatch(/TeamsShell/);
    expect(src).toMatch(/WallOfFame/);
  });

  it('reads the period URL searchParam and forwards it to data load', () => {
    expect(src).toMatch(/searchParams/);
    expect(src).toMatch(/parsePeriod/);
  });

  it('does not import the old TeamLeaderboardChart (demoted/removed per spec §5.1)', () => {
    expect(src).not.toMatch(/TeamLeaderboardChart/);
  });
});
