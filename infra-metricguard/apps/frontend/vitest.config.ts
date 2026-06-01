import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': resolve(__dirname, './src') },
  },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.{test,spec}.{ts,tsx}', 'src/**/*.{test,spec}.{ts,tsx}'],
    exclude: [
      'tests/a11y/**',
      'tests/visual/**',
      // tests/perf/** holds Playwright specs (web-vitals, INP, OG bundle, credits
      // bundle smoke). Plan 2 Inc 6 Task 6.10 adds tests/perf/settings-bundle-size.spec.ts
      // as a vitest config-grep test (not Playwright), so we whitelist by
      // enumerating the existing Playwright specs instead of a blanket exclude.
      'tests/perf/web-vitals-budget.spec.ts',
      'tests/perf/hero-inp.spec.ts',
      'tests/perf/og-bundle-size.spec.ts',
      'tests/perf/credits-bundle-size.spec.ts',
      'tests/perf/landing-bundle.spec.ts',
      'src/app/(public)/pricing/__tests__/a11y.spec.ts',
      'node_modules/**',
    ],
  },
});
