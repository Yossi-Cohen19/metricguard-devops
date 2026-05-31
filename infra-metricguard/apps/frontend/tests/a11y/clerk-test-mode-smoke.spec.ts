import { test, expect } from './fixtures/clerk-test';

test.describe('Clerk test-mode smoke', () => {
  test('fixture imports successfully and Clerk testing token harness is wired', async ({ page, hasClerkCreds }) => {
    if (!hasClerkCreds) {
      test.skip(true, 'No CLERK_SECRET_KEY in env — smoke skipped (expected in local dev).');
    }

    // With real Clerk creds, the fixture should have applied a testing token cookie
    // that lets us reach the dashboard without an interactive sign-in. Navigate to
    // the dashboard root and assert we don't get redirected to /sign-in.
    await page.goto('/');
    const url = page.url();
    expect(url).not.toContain('/sign-in');
  });
});
