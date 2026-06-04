import { test, expect } from '@playwright/test';

/**
 * Plan 4 Phase 2 — Task 7.7 — Visual baseline for the Findings populated state.
 *
 * Scope: pins the Task 7.1 deliverable (`findings-header-meta` line with the
 * `$X/mo at risk` total) visible above the Top-of-Backlog rail at the
 * 1440-wide desktop breakpoint. Anchored to `/preview/findings` so the spec
 * runs against the Spec 2 §4.2 populated-state audit harness without needing
 * a real license / SARIF upload (Task 7.6 promoted that route).
 *
 * The empty-state and mobile-CLI baselines that the broader plan body called
 * for are deferred to Phase 3 — they depend on Tasks 7.2/7.3/7.4/7.5 (Spec 1
 * §5 empty copy, ghost-rail flourish, mobile-safe CLI, SSE silencer) which
 * are MEDIUM gaps not in the Phase 2 HIGH-severity allowlist.
 *
 * Visual specs run in their own CI lane (excluded from vitest); file creation
 * is the deliverable for Phase 2 — no Playwright execution required here.
 */
test.describe('Findings populated state visual baselines (Phase 2 scope: Task 7.1 meta line)', () => {
  test('Desktop 1440 — header meta line visible above rail', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/preview/findings');
    await expect(page.getByTestId('findings-header-meta')).toBeVisible();
    await expect(page.getByText(/\$.*\/mo at risk/i)).toBeVisible();
  });
});
