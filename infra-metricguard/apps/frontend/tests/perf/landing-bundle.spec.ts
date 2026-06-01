import { test, expect } from '@playwright/test';
import { execSync } from 'node:child_process';

test.describe('Landing route bundle budget', () => {
  test('size-limit passes for the / route and X-Ray islands', () => {
    let stdout = '';
    try {
      stdout = execSync('npx size-limit --json', {
        cwd: process.cwd(),
        encoding: 'utf8',
      });
    } catch (err: unknown) {
      const e = err as { stdout?: string; stderr?: string };
      throw new Error(`size-limit failed:\n${e.stdout ?? ''}\n${e.stderr ?? ''}`);
    }
    const entries = JSON.parse(stdout) as Array<{ name: string; passed: boolean; size: number; limit: number }>;
    const landing = entries.find((e) => e.name.includes('landing route'));
    const islands = entries.find((e) => e.name.includes('landing hero X-Ray'));
    expect(landing?.passed, `landing route size ${landing?.size} > limit ${landing?.limit}`).toBe(true);
    expect(islands?.passed, `hero islands size ${islands?.size} > limit ${islands?.limit}`).toBe(true);
  });
});
