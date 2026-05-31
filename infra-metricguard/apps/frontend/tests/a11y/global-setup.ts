import { clerkSetup } from '@clerk/testing/playwright';

export default async function globalSetup() {
  if (!process.env.CLERK_SECRET_KEY || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    // Local dev / CI without Clerk creds — skip silently. Specs that need
    // Clerk testing tokens will skip via the per-page fixture in this same
    // directory. This avoids hard-failing builds where Clerk creds are
    // intentionally absent (e.g., OSS contributor builds).
    return;
  }
  await clerkSetup();
}
