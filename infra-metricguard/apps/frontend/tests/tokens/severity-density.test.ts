// Plan 4 Phase 2 Task 5.9 — GAP 7 closure.
// Verifies the severity-density-1..5 design tokens (defined in globals.css) are
// (a) reachable as .severity-density-N utility classes and (b) actually applied
// by the Pricing tier matrix so the 5-stop scale is visible to users, not just
// inert CSS vars. The former Detection Coverage band was removed from landing
// on 2026-07-06.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const GLOBALS_CSS = readFileSync(
  resolve(__dirname, '../../src/app/globals.css'),
  'utf8',
);
const FEATURE_MATRIX_TSX = readFileSync(
  resolve(__dirname, '../../src/components/pricing/feature-matrix.tsx'),
  'utf8',
);

describe('Plan 4 Phase 2 Task 5.9 — severity-density-1..5 tokens', () => {
  it('globals.css defines --mg-severity-density-1 through 5', () => {
    for (let i = 1; i <= 5; i++) {
      expect(GLOBALS_CSS).toMatch(new RegExp(`--mg-severity-density-${i}\\s*:`));
    }
  });

  it('globals.css exposes .severity-density-N utility classes for the 5-stop scale', () => {
    for (let i = 1; i <= 5; i++) {
      // Match the literal class definition `.severity-density-N` so a Tailwind
      // `bg-*` mirror alone is not enough — the canonical class must exist.
      expect(GLOBALS_CSS).toMatch(new RegExp(`\\.severity-density-${i}\\b`));
    }
  });

  it('Pricing feature-matrix uses density classes for tier unlock markers', () => {
    expect(FEATURE_MATRIX_TSX).toMatch(/severity-density-/);
  });
});
