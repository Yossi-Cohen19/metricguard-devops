import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

test('OG function bundles stay under 500 KB Vercel limit', () => {
  const buildExists = fs.existsSync(path.resolve(__dirname, '../../.next/server/app/api/og'));
  test.skip(!buildExists, 'Skipped: run `npm run build` before this perf test');
  const out = execFileSync('npx', ['size-limit', '--json'], { encoding: 'utf8' });
  const results = JSON.parse(out) as Array<{ name: string; size: number; limit: number; passed?: boolean }>;
  const overage = results.filter((r) => r.size > r.limit);
  expect(overage, JSON.stringify(overage, null, 2)).toHaveLength(0);
});
