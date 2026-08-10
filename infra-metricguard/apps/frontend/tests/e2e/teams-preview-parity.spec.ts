import { test, expect } from '@playwright/test';

/**
 * Plan 4 Phase 3 Task 8.10 — preview-parity audit.
 *
 * /preview/teams now mounts the EXACT populated branch of /teams (KPI strip
 * + PodiumHero + TeamsTable + TeamDetailDrawer trigger + WallOfFame) over a
 * deterministic demo fixture so reviewers can screenshot every Spec 5 surface
 * without a Clerk session or license key. This spec locks all five surfaces
 * — if any future edit drops one, parity breaks and CI flags it.
 *
 * Closes GAP 9 (populated surfaces unauditable from /preview) and the
 * companion documentation gap for GAP 10 (Ranks 4-10 demoted bar decision,
 * recorded inline in src/app/(dashboard)/teams/page.tsx).
 */
test.describe('/preview/teams — populated-branch parity', () => {
  test('renders KPI strip, Podium 1/2/3, Table, drawer-capable row, and resolved findings', async ({ page }) => {
    await page.goto('/preview/teams');

    // 1. KPI strip — "Estimated Team Waste" is the leftmost tile across both the
    //    populated dashboard and the preview surface.
    await expect(page.getByText('Estimated Team Waste')).toBeVisible();
    await expect(page.getByText('$6,520/mo')).toBeVisible();
    await expect(page.getByText(/estimate withheld|estimate unavailable|known subtotal/i)).toHaveCount(0);

    // 2. Podium ranks 1-3 — testids set by podium-hero.client.tsx.
    await expect(page.getByTestId('podium-rank-1')).toBeVisible();
    await expect(page.getByTestId('podium-rank-2')).toBeVisible();
    await expect(page.getByTestId('podium-rank-3')).toBeVisible();

    // 3. TeamsTable — Ranks 4-N live in a <Table>; assert role=table is
    //    mounted. The Ranks 4-10 demoted bar decision (see SPEC 5.1 comment
    //    at the top of (dashboard)/teams/page.tsx) collapses any compressed
    //    horizontal bar into this table — recharts would breach the 130 KB
    //    route budget — so the table IS the rank 4-N surface.
    await expect(page.getByRole('table')).toBeVisible();

    // 4. Drawer trigger — TeamsTable rows carry role="row" with aria-label
    //    set to display_name + tabIndex=0 + onClick. The fourth-ranked team
    //    in demoTeams is "Frontend" (estimated_cost=480), the first table
    //    body row after the podium consumes the top 3. Hovering / clicking
    //    that row opens the TeamDetailDrawer; we assert it is keyboard-
    //    focusable (the prerequisite of the drawer trigger) rather than
    //    forcing a click, because the Drawer's findings fetch will 401
    //    against the empty preview licenseKey and we don't need to test
    //    that branch here.
    const firstTableRow = page.getByRole('row').filter({ hasText: 'Frontend' }).first();
    await expect(firstTableRow).toBeVisible();
    await firstTableRow.focus();
    await expect(firstTableRow).toBeFocused();

    // 5. Resolved findings — populated with demoResolved so the ranked list path
    //    is exercised, not the teaching empty-state branch.
    await expect(page.getByText('Resolved findings')).toBeVisible();
    // The first resolved row is "Payments" (highest prior monthly estimate in
    // demoResolved). Asserting its text catches a fixture-swap regression.
    await expect(page.getByText(/payments/i).first()).toBeVisible();
    await expect(page.getByText(/\$2,400 prior monthly estimate/i)).toBeVisible();
  });
});
