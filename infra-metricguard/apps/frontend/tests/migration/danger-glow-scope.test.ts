import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

describe('--mg-danger-glow CI scope rule (Spec §10 risk 8) — Node version', () => {
  const frontendRoot = resolve(__dirname, '../..');
  const script = resolve(frontendRoot, 'scripts/check-danger-glow-scope.mjs');

  it('exits 0 when token only appears inside components/hero/ or the globals.css declaration', () => {
    const out = execFileSync('node', [script], {
      cwd: frontendRoot,
      encoding: 'utf8',
    });
    expect(out).toMatch(/danger-glow scope: OK/);
  });
});
