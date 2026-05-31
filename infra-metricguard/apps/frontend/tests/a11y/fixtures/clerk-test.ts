import { test as base, expect } from '@playwright/test';
import { setupClerkTestingToken } from '@clerk/testing/playwright';

type ClerkFixtures = {
  hasClerkCreds: boolean;
};

export const test = base.extend<ClerkFixtures>({
  hasClerkCreds: async ({}, use) => {
    const has = Boolean(
      process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    );
    await use(has);
  },

  page: async ({ page, hasClerkCreds }, use) => {
    if (hasClerkCreds) {
      // Token cookie that lets the page reach Clerk-gated routes without
      // an interactive sign-in. No-op when creds absent.
      await setupClerkTestingToken({ page });
    }
    await use(page);
  },
});

export { expect };
