// Test-only stub for @/components/quick-wins/share-buttons.client
// Real component lands in Task 6.8 (parallel agent worktree).
// This stub exists ONLY so Vite's import-analysis can resolve the module
// at transform time; the runtime mock in the test file replaces it.
import * as React from 'react';

export function ShareButtons(_props: { finding: unknown; size: unknown }) {
  return React.createElement('div', { 'data-testid': 'share-buttons-stub-real' });
}
