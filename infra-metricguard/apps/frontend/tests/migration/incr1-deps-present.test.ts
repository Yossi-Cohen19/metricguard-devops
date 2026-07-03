import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const pkg = JSON.parse(
  readFileSync(resolve(__dirname, '../../package.json'), 'utf8'),
) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

describe('Increment 1 dependency manifest (Spec 1 §9.1)', () => {
  const all = { ...pkg.dependencies, ...pkg.devDependencies };

  const required: Array<[string, RegExp]> = [
    ['motion', /^\^?12\.40\./],
    ['gsap', /^\^?3\.15\./],
    ['d3-hierarchy', /^\^?3\./],
    ['@vercel/og', /^\^?0\.6\./],
    ['size-limit', /^\^?11\./],
    ['@size-limit/preset-app', /^\^?11\./],
    ['@axe-core/playwright', /^\^?4\./],
    ['@playwright/test', /^\^?1\./],
    // 2026-06-29 ac454c9e5 upgraded the test stack to Vitest 4 + Vite 8
    // while closing Phase 6/8 blockers.
    ['vitest', /^\^?4\./],
    ['@testing-library/react', /^\^?16\./],
  ];

  for (const [name, range] of required) {
    it(`has ${name} at ${range}`, () => {
      expect(all[name], `missing ${name}`).toBeDefined();
      expect(all[name]).toMatch(range);
    });
  }
});
