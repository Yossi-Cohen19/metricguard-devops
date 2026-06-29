import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RUN_LIVE_SMOKE = process.env.MG_PRELAUNCH_LIVE_SMOKE === '1';

test.describe('pre-launch CLI -> SaaS smoke', () => {
  test.skip(!RUN_LIVE_SMOKE, 'Set MG_PRELAUNCH_LIVE_SMOKE=1 with a real MG_LICENSE_KEY to run the live smoke.');

  test('scans a tiny repo, uploads the report, and leaves the dashboard reachable', async ({ page }) => {
    const licenseKey = process.env.MG_LICENSE_KEY ?? process.env.METRICGUARD_LICENSE_KEY;
    expect(licenseKey, 'MG_LICENSE_KEY or METRICGUARD_LICENSE_KEY is required').toBeTruthy();

    const repoRoot = path.resolve(process.cwd(), '../../..');
    const cli = process.env.MG_PRELAUNCH_CLI ?? path.join(repoRoot, '.venv/bin/metricguard');
    const apiUrl = process.env.METRICGUARD_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'https://api.metricguard.io';
    const workdir = mkdtempSync(path.join(tmpdir(), 'metricguard-prelaunch-smoke-'));
    const report = path.join(workdir, 'metricguard.sarif');

    try {
      writeFileSync(
        path.join(workdir, 'app.py'),
        [
          'from prometheus_client import Counter',
          'requests_total = Counter("requests_total", "Requests", ["user_id"])',
          'def handle(user_id):',
          '    requests_total.labels(user_id=user_id).inc()',
          '',
        ].join('\n'),
      );

      const proc = spawnSync(
        cli,
        [
          'scan',
          workdir,
          '--workers',
          '10',
          '--format',
          'sarif',
          '--output',
          report,
          '--upload',
          '--api-url',
          apiUrl,
          '--license-key',
          licenseKey!,
          '--fail-on',
          'critical',
        ],
        {
          cwd: repoRoot,
          env: {
            ...process.env,
            MG_SCAN_HOST_REDACT: '1',
            MG_UPLOAD_REDACT_REPO: '1',
          },
          encoding: 'utf8',
        },
      );

      const combined = `${proc.stdout}\n${proc.stderr}`;
      expect(proc.status, combined).toBe(0);
      expect(combined).toContain('Uploaded results to MetricGuard SaaS');

      await page.goto('/overview');
      await expect(page).toHaveURL(/\/(overview|sign-in|sign-up)/);
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });
});
