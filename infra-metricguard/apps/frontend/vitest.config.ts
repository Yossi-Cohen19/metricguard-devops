import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      // Test-only stub for @/components/quick-wins/share-buttons.client.
      // Real impl lands in parallel Task 6.8 worktree; this entry exists so
      // Vite's transform-stage import-analysis can resolve the path.
      // Per-test vi.mock replaces the module at runtime.
      {
        find: /^@\/components\/quick-wins\/share-buttons\.client$/,
        replacement: resolve(__dirname, './tests/__stubs__/share-buttons.client.stub.tsx'),
      },
      { find: '@', replacement: resolve(__dirname, './src') },
    ],
  },
  test: {
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.{test,spec}.{ts,tsx}', 'src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['tests/a11y/**', 'tests/visual/**', 'tests/perf/**', 'node_modules/**'],
  },
});
