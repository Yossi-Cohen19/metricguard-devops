import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

export default defineConfig({
  testDir: './tests',
  testMatch: [
    'a11y/**/*.spec.ts',
    'visual/**/*.spec.ts',
    'visual/**/*.spec.tsx',
    'perf/**/*.spec.ts',
    'e2e/**/*.spec.ts',
  ],
  // perf/settings-bundle-size.spec.ts is a vitest config-grep test (Plan 2 Inc
  // 6 Task 6.10), not a Playwright browser test — skip it here.
  testIgnore: ['perf/settings-bundle-size.spec.ts'],
  snapshotDir: './tests/__snapshots__',
  globalSetup: path.resolve(__dirname, './tests/a11y/global-setup.ts'),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? 'github' : 'list',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    // Plan 4 Phase 2 Task 8.8 — keep videos only when a test fails so the
    // shared default doesn't accumulate gigabytes across a11y/visual/e2e
    // runs. The teams-podium-sweep spec deliberately overrides to
    // `video: 'on'` because its video IS the deliverable artifact.
    video: 'retain-on-failure',
  },
  webServer: {
    // Use `npm run dev` because next.config.ts sets output: "standalone",
    // which makes `next start` non-functional (it warns and refuses to serve).
    // Production deploys use `node .next/standalone/server.js` via Docker.
    // For local + CI a11y gates, `next dev` is the faithful choice.
    command: 'npm run dev',
    port: 3000,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
