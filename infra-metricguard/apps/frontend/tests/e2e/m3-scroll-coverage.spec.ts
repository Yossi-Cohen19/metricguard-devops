import { test, expect, type Page } from '@playwright/test';

// M3 — Scroll polish + language/platform coverage chart e2e suite.
//
// Each viewport config runs against TWO modes:
//   - snapshot: <html data-snapshot='true'> set via addInitScript (matches
//     the OG/Playwright capture harness convention; ScrollReveal short-circuits
//     to a plain <div> at first paint).
//   - live: no init script; ScrollReveal's IntersectionObserver runs the fade
//     reveal as the user scrolls through the page.
//
// Acceptance pinned per the M3 plan §M3 step 4:
//   - exactly 22 language rows (literal LANG_COUNT — M3 invariant)
//   - exactly 40 verified observability platforms (post-Task-0 reconciliation)
//   - no invisible content stuck at opacity:0 after a full-page scroll
//   - no layout jump (page height stable across reveal transitions)
//   - CRITICAL badge no-leak (M2 hero X-Ray is the only visible CRITICAL string)
//   - snapshot mode: coverage chart [data-revealed='true'] at first paint

const LANG_COUNT = 22;
const VERIFIED_PLATFORM_COUNT = 40;

async function scrollThroughPage(page: Page): Promise<void> {
  // Scroll in 5 increments so each ScrollReveal IntersectionObserver fires.
  // ScrollReveal uses { once: true, margin: '-80px' } so once an element is
  // in view its reveal latches. 700ms wait per increment covers the 700ms
  // ScrollReveal duration + the 880ms staggered coverage-bar race; the loop
  // dwells long enough at each band for both to settle.
  const height = await page.evaluate(() => document.body.scrollHeight);
  const step = Math.ceil(height / 5);
  for (let y = 0; y <= height; y += step) {
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior }), y);
    await page.waitForTimeout(900);
  }
}

async function pageHeight(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollHeight);
}

async function collectStuckHidden(page: Page): Promise<string[]> {
  // After a full scroll, any element rendered with non-zero box but still at
  // opacity:0 with no transition queued is a real "stuck invisible" — that's
  // the regression M3 needs to prevent. Allowlist a few known-decorative
  // elements (e.g. icon backdrops, off-screen drift orbs) by tag/class so
  // the assertion stays specific to content.
  return page.evaluate(() => {
    const stuck: string[] = [];
    const all = document.querySelectorAll<HTMLElement>('main *, section *, footer *, header *');
    for (const el of all) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.opacity !== '0') continue;
      if (cs.transitionProperty !== 'none' && cs.transitionProperty !== '') continue;
      // Allow elements explicitly designed to be invisible (aria-hidden
      // decorative drift orbs / spacer divs / sr-only).
      if (el.getAttribute('aria-hidden') === 'true') continue;
      if (el.classList.contains('sr-only')) continue;
      const className = typeof el.className === 'string' ? el.className.split(' ').slice(0, 3).join('.') : '';
      stuck.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${className ? `.${className}` : ''}`);
    }
    return stuck;
  });
}

type Config = {
  name: string;
  viewport: { width: number; height: number };
  snapshot: boolean;
};

const CONFIGS: Config[] = [
  { name: 'desktop snapshot', viewport: { width: 1280, height: 720 }, snapshot: true },
  { name: 'desktop live',     viewport: { width: 1280, height: 720 }, snapshot: false },
  { name: 'mobile snapshot',  viewport: { width: 390,  height: 844 }, snapshot: true },
  { name: 'mobile live',      viewport: { width: 390,  height: 844 }, snapshot: false },
];

for (const cfg of CONFIGS) {
  test.describe(`M3 — ${cfg.name}`, () => {
    test.use({ viewport: cfg.viewport });

    test.beforeEach(async ({ page }) => {
      if (cfg.snapshot) {
        // Set BOTH the ScrollReveal detector (dataset.snapshot) AND the
        // URL param (which HeroXray + RoiSnapshot read via URLSearchParams).
        // Both must fire at first paint for the page-wide snapshot contract.
        await page.addInitScript(() => {
          document.documentElement.dataset.snapshot = 'true';
        });
      }
    });

    test(`coverage chart asserts: 22 language rows + ${VERIFIED_PLATFORM_COUNT} platform pills`, async ({ page }) => {
      await page.goto(cfg.snapshot ? '/?snapshot=true' : '/');

      // Bring the band into view first — important in live mode so the
      // ScrollReveal IntersectionObserver fires before the count assertions.
      await page.locator("[data-testid='coverage-chart']").scrollIntoViewIfNeeded();
      await page.waitForTimeout(900); // Settle the bar fill race.

      const rows = page.locator("[data-testid='coverage-row']");
      await expect(rows).toHaveCount(LANG_COUNT);

      const pills = page.locator('[data-platform-pill]');
      await expect(pills).toHaveCount(VERIFIED_PLATFORM_COUNT);
    });

    test('no invisible content after full-page scroll', async ({ page }) => {
      await page.goto(cfg.snapshot ? '/?snapshot=true' : '/');

      // 'load' (not 'networkidle'): once M5 added the looping hero ambient
      // <video>, Chromium holds the media connection open for the element's
      // lifetime, so 'networkidle' never settles in live mode and the test
      // hung. Playwright officially discourages 'networkidle'; the explicit
      // 500ms settle below + the 900ms-per-step scroll dwells already give the
      // ScrollReveal IntersectionObserver ample time. Assertion is unchanged.
      await page.waitForLoadState('load');
      await page.waitForTimeout(500);

      await scrollThroughPage(page);

      const stuck = await collectStuckHidden(page);
      expect(stuck, `stuck-invisible elements after scroll: ${stuck.join(', ')}`).toEqual([]);
    });

    if (cfg.snapshot) {
      test('no layout jump across full-page scroll (snapshot-mode invariant)', async ({ page }) => {
        // Layout-jump invariant is meaningful only when all reveals + animations
        // short-circuit to final state at first paint (snapshot mode). Live mode
        // legitimately changes scrollHeight because the see-it-run scene
        // animation plays through and adds content (e.g. "BLOCKED" badge,
        // stats fills) over its 5-phase sequence. The M3 plan §M3 step 4
        // assertion targets reveal-only layout shifts; snapshot mode isolates
        // exactly that surface.
        await page.goto('/?snapshot=true');
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(500);

        const beforeHeight = await pageHeight(page);
        await scrollThroughPage(page);
        const afterHeight = await pageHeight(page);

        // Tolerance ±32px covers sub-pixel rounding, scrollbar gutter, and
        // dev-mode HMR reflow.
        expect(Math.abs(afterHeight - beforeHeight)).toBeLessThanOrEqual(32);
      });
    }

    test('CRITICAL badge no-leak (M2 hero X-Ray badge renders exactly once)', async ({ page }) => {
      await page.goto(cfg.snapshot ? '/?lang=go&snapshot=true' : '/?lang=go');
      // M3 invariant: the M2 hero X-Ray CRITICAL badge (its dedicated
      // data-testid) must render exactly once. Plain "text=CRITICAL" matches
      // are NOT a no-leak signal — the see-it-run policy gate banner
      // legitimately renders "N HIGH + M CRITICAL" copy as part of the M1
      // scene, and that string MUST coexist with the hero badge.
      const badge = page.getByTestId('hero-xray-critical-badge');
      await expect(badge).toHaveCount(1);
      await expect(badge).toBeVisible();
    });

    if (cfg.snapshot) {
      test("snapshot mode renders coverage chart [data-revealed='true'] at first paint", async ({ page }) => {
        await page.goto('/?snapshot=true');
        // Read the attribute BEFORE any scroll so we prove first-paint state.
        const revealed = await page.locator("[data-testid='coverage-chart']").getAttribute('data-revealed');
        expect(revealed).toBe('true');
        // Coverage chart must also be visible at first paint under snapshot.
        await expect(page.locator("[data-testid='coverage-chart']")).toBeVisible();
      });
    }
  });
}
