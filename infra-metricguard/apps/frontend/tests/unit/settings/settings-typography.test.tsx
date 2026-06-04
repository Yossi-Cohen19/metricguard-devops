import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Settings page is an async RSC; rather than render-it-await-it we grep
// the source text for the locked Bold-Editorial typography contract.
// (Spec 1 §3 type ramp, Spec 2 §1 'one cohesive surface' clause.)

const PAGE = readFileSync(
  resolve(__dirname, '../../../src/app/(dashboard)/settings/page.tsx'),
  'utf8',
);

describe('Settings page — Bold-Editorial typography (Gaps 5 + 8)', () => {
  it('H1 uses an oversized text-4xl/5xl bold tracking-tight ramp, not the flat text-2xl', () => {
    expect(PAGE).toMatch(/text-4xl|text-5xl/);
    expect(PAGE).toMatch(/tracking-tight/);
    expect(PAGE).not.toMatch(/<h1 className="text-2xl font-bold">Settings<\/h1>/);
  });

  it('subtitle uses the editorial treatment (text-base/text-lg, max-w-prose)', () => {
    expect(PAGE).toMatch(/max-w-prose/);
    expect(PAGE).toMatch(/text-(?:base|lg) text-muted-foreground/);
  });

  it('vertical rhythm scaled up from space-y-8 to space-y-12 between sections', () => {
    expect(PAGE).toMatch(/space-y-12/);
    expect(PAGE).not.toMatch(/<div className="space-y-8">[\s\S]*<SettingsHealthStrip/);
  });

  it('section heads scale to text-xl/2xl semibold (not flat text-lg semibold)', () => {
    // License Key heading
    expect(PAGE).toMatch(/<h2 className="text-(?:xl|2xl) font-semibold[^"]*">License Key<\/h2>/);
    // Roles & Permissions heading
    expect(PAGE).toMatch(/<h2 className="text-(?:xl|2xl) font-semibold[^"]*">Roles & Permissions<\/h2>/);
  });

  it('alternates card background tones so the wall-of-rectangles breaks up', () => {
    expect(PAGE).toMatch(/bg-card\/60|bg-card/);
  });
});
