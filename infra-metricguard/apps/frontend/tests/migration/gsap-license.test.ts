import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

describe('third-party license entries', () => {
  it('lists gsap in THIRD_PARTY_LICENSES.md', () => {
    const licensePath = resolve(__dirname, '../../../../THIRD_PARTY_LICENSES.md');
    expect(existsSync(licensePath), `expected ${licensePath} to exist`).toBe(true);
    const contents = readFileSync(licensePath, 'utf8');
    expect(contents).toMatch(/gsap/i);
    expect(contents).toMatch(/Webflow Standard No-Charge/i);
  });
});
