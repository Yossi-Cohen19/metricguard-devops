import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Vitest/jsdom replaces `import.meta.url` in test files with `self.location`
 * (the jsdom base URL), which is always an http:// URL — not a file:// URL.
 * `node:fs.readFile(new URL(relative, import.meta.url))` therefore fails with
 * "The URL must be of scheme file".
 *
 * This plugin intercepts test files and rewrites:
 *   new URL('...relative...', import.meta.url)
 * to:
 *   new URL('file://<absolute-path-of-resolved-file>')
 *
 * This restores the same behaviour that vitest's `forks` pool (Node.js process
 * isolation) provides out of the box, making RSC source-text checks work in
 * the default `threads` + jsdom environment.
 */
function testFileUrlPlugin(): Plugin {
  const urlRE = /\bnew\s+URL\s*\(\s*(['"`])([^'"`]+)\1\s*,\s*import\.meta\.url\s*\)/g;
  return {
    name: 'mg:test-file-url',
    enforce: 'pre',
    transform(code, id) {
      // Only rewrite inside test files where import.meta.url is used with new URL()
      if (!id.includes('/tests/') && !id.endsWith('.test.tsx') && !id.endsWith('.test.ts')) return;
      if (!code.includes('import.meta.url') || !code.includes('new URL')) return;
      const dir = dirname(id);
      const updated = code.replace(urlRE, (_match, _q, rel) => {
        const abs = resolve(dir, rel);
        return `new URL('file://${abs}')`;
      });
      return updated !== code ? { code: updated, map: null } : null;
    },
  };
}

export default defineConfig({
  plugins: [react(), testFileUrlPlugin()],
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
      'tests/e2e/**',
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
